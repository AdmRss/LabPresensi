import { collection, onSnapshot, query, Timestamp, where } from 'firebase/firestore';
import { getFunctions, httpsCallable } from 'firebase/functions';
import { app, auth, db, localEmulators } from '@/lib/firebase';

export type PaymentStatus = 'pending' | 'success' | 'failed' | 'waived';
export type PaymentRow = {
  id: string; billId: string; session: string; amount: number; status: PaymentStatus;
  billed: number; created: number; attendance?: string; recorded?: number; lateMs?: number; reviewRequired: boolean;
};

export function subscribePayments(path: string, history: boolean, uid: string,
  onData: (rows: PaymentRow[], cached: boolean) => void, onError: () => void) {
  const own = query(collection(db, path), where('praktikanUid', '==', uid));
  return onSnapshot(own, { includeMetadataChanges: true }, snapshot => {
    if (auth.currentUser?.uid !== uid || snapshot.metadata.hasPendingWrites) return;
    const rows: PaymentRow[] = [];
    for (const item of snapshot.docs) {
      const data = item.data();
      // A reservation may still be waiting for the first successful response from the gateway.
      if (history && !data.checkoutUrl && !data.gatewayState) continue;
      const status = history ? (data.cancelledByLeave && data.status !== 'success' ? 'waived' : data.status) : data.statusPembayaran;
      if (!['success', 'pending', 'failed', 'waived'].includes(status) || data.praktikanUid !== uid ||
        !Number.isSafeInteger(data.nominal) || data.nominal <= 0 || !(data.tanggalTagihan instanceof Timestamp) ||
        !(data.createdAt instanceof Timestamp)) { onError(); return; }
      rows.push({ id: item.id, billId: history ? data.tagihanId : item.id, status, session: data.sesiLabel || data.sesiId,
        reviewRequired: data.reviewRequired === true, amount: data.nominal, billed: data.tanggalTagihan.toMillis(), created: data.createdAt.toMillis(),
        attendance: data.presensiId, recorded: data.recordedAt?.toMillis(), lateMs: data.durasiLewatToleransiMs });
    }
    onData(rows.sort((a, b) => b.created - a.created), snapshot.metadata.fromCache);
  }, onError);
}

export async function getCheckoutUrl(billId: string, uid: string) {
  if (auth.currentUser?.uid !== uid) throw new Error('Akun telah berubah.');
  const create = httpsCallable<{ tagihanId: string }, { checkoutUrl: string; mode?: 'mock' | 'sandbox' }>(
    getFunctions(app, 'us-central1'), 'createPaymentTransaction',
  );
  const { data } = await create({ tagihanId: billId });
  if (auth.currentUser?.uid !== uid || typeof data.checkoutUrl !== 'string') throw new Error('Checkout tidak tersedia.');
  if (localEmulators && data.mode === 'mock') {
    const match = /^https:\/\/checkout\.labpresensi\.invalid\/(mock-[0-9a-f-]{36})$/.exec(data.checkoutUrl);
    if (match) return { mode: 'mock' as const, orderId: match[1] };
  } else if (/^https:\/\/app-sandbox\.duitku\.com\//.test(data.checkoutUrl)) {
    return { mode: 'sandbox' as const, url: data.checkoutUrl };
  }
  throw new Error('Checkout tidak tersedia.');
}

export async function checkPaymentStatus(billId: string) {
  await httpsCallable(getFunctions(app, 'us-central1'), 'checkPaymentStatus')({ tagihanId: billId });
}
