import { randomUUID } from 'node:crypto';
import { FieldValue, Timestamp, type DocumentSnapshot, type Firestore, type Transaction } from 'firebase-admin/firestore';
import { HttpsError } from 'firebase-functions/v2/https';
import { isDocumentId } from '../notifications/types';
import { positiveRupiah, type PaymentCollections } from './fines';
import { checkoutMinutes, InvalidNotification, signedOrder, type PaymentGateway } from './duitku';
const checkoutLifetime = checkoutMinutes * 60_000;

// Emulator berisi akun uji; alamat asli tidak dikirim ke layanan luar dari komputer pengembang.
function payerEmail(gateway: PaymentGateway, uid: string, email: unknown) {
  if (process.env.FUNCTIONS_EMULATOR === 'true' || gateway.mode === 'mock' || typeof email !== 'string' || !email) {
    return 'praktikan-' + uid.slice(0, 12).toLowerCase() + '@example.com';
  }
  return email;
}

function flagLeaveReview(db: Firestore, tx: Transaction, izinId: string) {
  tx.set(db.collection('izin').doc(izinId), { perluTinjauanBayar: true }, { merge: true });
}

export async function createPaymentTransaction(db: Firestore, paths: PaymentCollections, gateway: PaymentGateway,
  uid: string | undefined, input: unknown) {
  if (!isDocumentId(uid)) throw new HttpsError('unauthenticated', 'Silakan masuk kembali.');
  if (!input || typeof input !== 'object' || !('tagihanId' in input) || !isDocumentId(input.tagihanId) ||
    Object.keys(input).length !== 1) throw new HttpsError('invalid-argument', 'Permintaan tagihan tidak valid.');
  const bill = db.collection(paths.bills).doc(input.tagihanId);
  const orders = db.collection(paths.payments);
  const claim = randomUUID();
  // Invoice kedaluwarsa diganti, tetapi pembayaran yang mungkin sudah masuk diperiksa lebih dulu.
  await syncPaymentStatus(db, paths, gateway, uid, input.tagihanId, true);
  const reserved = await db.runTransaction(async tx => {
    const [account, invoice] = await tx.getAll(db.collection('users').doc(uid), bill);
    const row = invoice.data();
    if (account.get('role') !== 'praktikan' || row?.praktikanUid !== uid) {
      throw new HttpsError('permission-denied', 'Tagihan tidak dapat diakses.');
    }
    if (row.waivedByLeave || !positiveRupiah(row.nominal) || !['pending', 'failed'].includes(row.statusPembayaran)) {
      throw new HttpsError('failed-precondition', 'Tagihan tidak dapat dibayar.');
    }
    const leave = await tx.get(db.collection('izin').doc(row.presensiId));
    if (leave.get('status') === 'DITERIMA') throw new HttpsError('failed-precondition', 'Izin diterima. Tagihan perlu ditinjau.');
    const prior = row.activeOrderId ? await tx.get(orders.doc(row.activeOrderId)) : null;
    if (prior && !prior.exists) throw new Error('Referensi transaksi tidak ditemukan.');
    if (prior && prior.id.startsWith('mock-') !== (gateway.mode === 'mock')) {
      throw new HttpsError('failed-precondition', 'Gunakan data emulator yang baru saat mengganti mode pembayaran.');
    }
    const previous = prior?.data();
    const now = Date.now();
    if (previous && (previous.tagihanId !== bill.id || previous.praktikanUid !== uid || previous.nominal !== row.nominal)) {
      throw new Error('Referensi transaksi tidak cocok.');
    }
    const expired = Boolean(previous?.checkoutUrl) && previous!.checkoutExpiresAt.toMillis() <= now;
    const renew = !previous || expired || previous.gatewayState === 'expire';
    const order = renew ? orders.doc(gateway.mode === 'mock' ? 'mock-' + randomUUID() : randomUUID()) : prior!.ref;
    if (!renew && previous?.checkoutUrl && previous.checkoutExpiresAt.toMillis() > now) {
      return { order, amount: row.nominal, url: String(previous.checkoutUrl), email: '' };
    }
    if (!renew && previous?.leaseUntil?.toMillis() > now) {
      throw new HttpsError('aborted', 'Checkout sedang disiapkan. Coba lagi sebentar.');
    }
    // Reserve before contacting Snap. A retry after an uncertain POST keeps the same order ID.
    const lease = { claim, leaseUntil: Timestamp.fromMillis(now + 60_000) };
    const stamp = FieldValue.serverTimestamp();
    if (renew) {
      tx.create(order, { ...lease, orderId: order.id, tagihanId: bill.id, praktikanUid: uid,
        sesiId: row.sesiId, sesiLabel: row.sesiLabel, nominal: row.nominal, tanggalTagihan: row.tanggalTagihan,
        createdAt: stamp, updatedAt: stamp, paidAt: null, status: 'pending', paymentGateway: 'duitku-sandbox' });
      tx.update(bill, { activeOrderId: order.id, statusPembayaran: 'pending', updatedAt: stamp });
    } else tx.update(order, lease);
    return { order, amount: row.nominal, url: null, email: payerEmail(gateway, uid, account.get('email')) };
  });
  if (reserved.url) return { checkoutUrl: reserved.url };
  const startedAt = Date.now();
  try {
    const checkoutUrl = await gateway.checkout(reserved.order.id, reserved.amount, reserved.email);
    const payable = await db.runTransaction(async tx => {
      const [current, invoice] = await tx.getAll(reserved.order, bill);
      if (current.get('claim') !== claim || current.get('status') === 'success') {
        throw new HttpsError('aborted', 'Transaksi telah berubah. Buka kembali tagihan.');
      }
      tx.update(reserved.order, { checkoutUrl, checkoutExpiresAt: Timestamp.fromMillis(startedAt + checkoutLifetime),
        claim: null, leaseUntil: null, updatedAt: FieldValue.serverTimestamp() });
      return !invoice.get('waivedByLeave');
    });
    if (!payable) throw new HttpsError('failed-precondition', 'Denda dibebaskan karena izin diterima.');
    return { checkoutUrl };
  } catch (error) {
    await db.runTransaction(async tx => {
      if ((await tx.get(reserved.order)).get('claim') === claim) tx.update(reserved.order, { claim: null, leaseUntil: null });
    });
    throw error;
  }
}

export async function processPaymentWebhook(db: Firestore, paths: PaymentCollections,
  account: { merchantCode: string; apiKey: string }, gateway: PaymentGateway, body: unknown) {
  const { order, amount } = signedOrder(body, account.merchantCode, account.apiKey);
  if (order.startsWith('mock-') !== (gateway.mode === 'mock')) throw new InvalidNotification();
  const snapshot = await db.collection(paths.payments).doc(order).get();
  if (!snapshot.exists) return; // Other orders may use the same merchant notification URL.
  if (snapshot.get('nominal') !== amount) throw new InvalidNotification();
  await applyGatewayStatus(db, paths, gateway, snapshot);
}

// Status hanya berubah dari jawaban gateway, baik dipicu callback maupun permintaan praktikan.
async function applyGatewayStatus(db: Firestore, paths: PaymentCollections, gateway: PaymentGateway, snapshot: DocumentSnapshot) {
  const ref = snapshot.ref;
  const amount: number = snapshot.get('nominal');
  const verified = await gateway.status(ref.id, amount);
  if (!verified.status) return;
  const { status, gatewayState } = verified;
  await db.runTransaction(async tx => {
    const current = await tx.get(ref);
    if (current.get('status') === 'success' ||
      (current.get('status') === status && current.get('gatewayState') === gatewayState)) return;
    // A newer handler may have committed while the status check was in flight. Ask for a retry.
    if (!snapshot.updateTime?.isEqual(current.updateTime!)) throw new Error('Verifikasi bersamaan. Ulangi notifikasi.');
    const bill = db.collection(paths.bills).doc(current.get('tagihanId'));
    const invoice = await tx.get(bill);
    if (invoice.get('praktikanUid') !== current.get('praktikanUid') || invoice.get('nominal') !== amount) {
      throw new Error('Relasi transaksi dan tagihan tidak cocok.');
    }
    const stamp = FieldValue.serverTimestamp();
    tx.update(ref, { status, gatewayState, updatedAt: stamp, ...(status === 'success' ? { paidAt: stamp } : {}) });
    if (invoice.get('waivedByLeave')) {
      if (status === 'success') {
        tx.update(bill, { statusPembayaran: 'success', reviewRequired: true, paidAt: stamp, updatedAt: stamp });
        flagLeaveReview(db, tx, invoice.get('waivedByLeave'));
      }
    } else if (invoice.get('statusPembayaran') !== 'success' && (invoice.get('activeOrderId') === ref.id || status === 'success')) {
      tx.update(bill, { statusPembayaran: status, updatedAt: stamp, ...(status === 'success' ? { paidAt: stamp } : {}) });
    }
  });
}

export async function syncPaymentStatus(db: Firestore, paths: PaymentCollections, gateway: PaymentGateway,
  uid: string, billId: unknown, onlyExpired = false) {
  if (!isDocumentId(billId)) throw new HttpsError('invalid-argument', 'Permintaan tagihan tidak valid.');
  const invoice = await db.collection(paths.bills).doc(billId).get();
  if (invoice.get('praktikanUid') !== uid) throw new HttpsError('permission-denied', 'Tagihan tidak dapat diakses.');
  const orderId = invoice.get('activeOrderId');
  if (!orderId) return;
  const order = await db.collection(paths.payments).doc(orderId).get();
  if (order.get('tagihanId') !== billId || order.get('status') === 'success' || !order.get('checkoutUrl')) return;
  if (onlyExpired && order.get('checkoutExpiresAt').toMillis() > Date.now()) return;
  if (String(orderId).startsWith('mock-') !== (gateway.mode === 'mock')) return;
  await applyGatewayStatus(db, paths, gateway, order);
}

// Trigger retries if approval races the initial Snap request. Keep the order for audit.
export async function cancelLeaveCheckout(db: Firestore, paths: PaymentCollections, gateway: PaymentGateway, billId: string) {
  const bill = db.collection(paths.bills).doc(billId);
  const invoice = await bill.get();
  const orderId = invoice.get('activeOrderId');
  if (!invoice.get('waivedByLeave') || !orderId || invoice.get('statusPembayaran') === 'success') return;
  const ref = db.collection(paths.payments).doc(orderId);
  const order = await ref.get();
  if (order.get('tagihanId') !== billId) throw new Error('Referensi checkout tidak sesuai.');
  if (order.get('status') !== 'pending') return;
  const url = order.get('checkoutUrl');
  if (!url) {
    if (order.get('leaseUntil')?.toMillis() > Date.now()) throw new Error('Checkout masih disiapkan.');
    return;
  }
  const result = await gateway.cancelCheckout(orderId, invoice.get('nominal'));
  if (result === 'open') return; // Tagihan tetap dibebaskan. Pembayaran susulan ditandai oleh applyGatewayStatus.
  await db.runTransaction(async tx => {
    const current = await tx.get(ref);
    if (current.get('status') === 'success' || current.get('cancelledByLeave')) return;
    const stamp = FieldValue.serverTimestamp();
    if (result === 'paid') {
      tx.update(ref, { status: 'success', paidAt: stamp, updatedAt: stamp });
      tx.update(bill, { statusPembayaran: 'success', reviewRequired: true, paidAt: stamp, updatedAt: stamp });
      flagLeaveReview(db, tx, invoice.get('waivedByLeave'));
    } else {
      tx.update(ref, { status: 'failed', cancelledByLeave: true, updatedAt: stamp });
    }
  });
}
