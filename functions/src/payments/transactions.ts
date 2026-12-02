import { randomUUID } from 'node:crypto';
import { FieldValue, Timestamp, type Firestore } from 'firebase-admin/firestore';
import { HttpsError } from 'firebase-functions/v2/https';
import { isDocumentId } from '../notifications/types';
import { positiveRupiah, type PaymentCollections } from './fines';
import { InvalidNotification, signedOrder, type PaymentGateway } from './midtrans';
const checkoutLifetime = 24 * 60 * 60_000;

export async function createPaymentTransaction(db: Firestore, paths: PaymentCollections, gateway: PaymentGateway,
  uid: string | undefined, input: unknown) {
  if (!isDocumentId(uid)) throw new HttpsError('unauthenticated', 'Silakan masuk kembali.');
  if (!input || typeof input !== 'object' || !('tagihanId' in input) || !isDocumentId(input.tagihanId) ||
    Object.keys(input).length !== 1) throw new HttpsError('invalid-argument', 'Permintaan tagihan tidak valid.');
  const bill = db.collection(paths.bills).doc(input.tagihanId);
  const orders = db.collection(paths.payments);
  const claim = randomUUID();
  const reserved = await db.runTransaction(async tx => {
    const [account, invoice] = await tx.getAll(db.collection('users').doc(uid), bill);
    const row = invoice.data();
    if (account.get('role') !== 'PRAKTIKAN' || row?.praktikanUid !== uid) {
      throw new HttpsError('permission-denied', 'Tagihan tidak dapat diakses.');
    }
    if (!positiveRupiah(row.nominal) || !['pending', 'failed'].includes(row.statusPembayaran)) {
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
    const renew = !previous || ['expire', 'cancel'].includes(previous.gatewayState);
    const order = renew ? orders.doc(gateway.mode === 'mock' ? 'mock-' + randomUUID() : randomUUID()) : prior!.ref;
    if (!renew && previous?.checkoutUrl && previous.checkoutExpiresAt.toMillis() > now) {
      return { order, amount: row.nominal, url: String(previous.checkoutUrl) };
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
        createdAt: stamp, updatedAt: stamp, paidAt: null, status: 'pending', paymentGateway: 'midtrans-sandbox' });
      tx.update(bill, { activeOrderId: order.id, statusPembayaran: 'pending', updatedAt: stamp });
    } else tx.update(order, lease);
    return { order, amount: row.nominal, url: null };
  });
  if (reserved.url) return { checkoutUrl: reserved.url };
  const startedAt = Date.now();
  try {
    const checkoutUrl = await gateway.checkout(reserved.order.id, reserved.amount);
    await db.runTransaction(async tx => {
      const current = await tx.get(reserved.order);
      if (current.get('claim') !== claim || current.get('status') === 'success') {
        throw new HttpsError('aborted', 'Transaksi telah berubah. Buka kembali tagihan.');
      }
      tx.update(reserved.order, { checkoutUrl, checkoutExpiresAt: Timestamp.fromMillis(startedAt + checkoutLifetime),
        claim: null, leaseUntil: null, updatedAt: FieldValue.serverTimestamp() });
    });
    return { checkoutUrl };
  } catch (error) {
    await db.runTransaction(async tx => {
      if ((await tx.get(reserved.order)).get('claim') === claim) tx.update(reserved.order, { claim: null, leaseUntil: null });
    });
    throw error;
  }
}

export async function processPaymentWebhook(db: Firestore, paths: PaymentCollections, signatureSecret: string,
  gateway: PaymentGateway, body: unknown) {
  const { order, amount } = signedOrder(body, signatureSecret);
  if (order.startsWith('mock-') !== (gateway.mode === 'mock')) throw new InvalidNotification();
  const ref = db.collection(paths.payments).doc(order);
  const snapshot = await ref.get();
  if (!snapshot.exists) return; // Other orders may use the same merchant notification URL.
  if (snapshot.get('nominal') !== amount) throw new InvalidNotification();
  const verified = await gateway.status(order, amount);
  if (!verified.status) return;
  const { status, gatewayState } = verified;
  await db.runTransaction(async tx => {
    const current = await tx.get(ref);
    if (current.get('status') === 'success' ||
      (current.get('status') === status && current.get('gatewayState') === gatewayState)) return;
    // A newer handler may have committed while Get Status was in flight. Ask Midtrans to retry.
    if (!snapshot.updateTime?.isEqual(current.updateTime!)) throw new Error('Verifikasi bersamaan. Ulangi notifikasi.');
    const bill = db.collection(paths.bills).doc(current.get('tagihanId'));
    const invoice = await tx.get(bill);
    if (invoice.get('praktikanUid') !== current.get('praktikanUid') || invoice.get('nominal') !== amount) {
      throw new Error('Relasi transaksi dan tagihan tidak cocok.');
    }
    const stamp = FieldValue.serverTimestamp();
    tx.update(ref, { status, gatewayState, updatedAt: stamp, ...(status === 'success' ? { paidAt: stamp } : {}) });
    if (invoice.get('statusPembayaran') !== 'success' && (invoice.get('activeOrderId') === order || status === 'success')) {
      tx.update(bill, { statusPembayaran: status, updatedAt: stamp });
    }
  });
}
