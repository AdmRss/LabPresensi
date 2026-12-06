import { FieldValue, type Firestore } from 'firebase-admin/firestore';
import { HttpsError } from 'firebase-functions/v2/https';
import { sessionFinished } from '../distribution/sessionState';
import { isDocumentId } from '../notifications/types';
import type { PaymentCollections } from './fines';

export async function decideLeave(db: Firestore, paths: PaymentCollections, uid: string | undefined, input: unknown) {
  if (!uid) throw new HttpsError('unauthenticated', 'Masuk sebagai Asprak.');
  if (!input || typeof input !== 'object' || !('izinId' in input) || !isDocumentId(input.izinId)
      || !('status' in input) || (input.status !== 'DITERIMA' && input.status !== 'DITOLAK')) {
    throw new HttpsError('invalid-argument', 'Keputusan izin tidak valid.');
  }
  const { izinId, status } = input;
  await db.runTransaction(async tx => {
    const [account, leave, bill] = await tx.getAll(db.doc('users/' + uid), db.doc('izin/' + izinId),
      db.collection(paths.bills).doc(izinId));
    const row = leave.data();
    if (!row || account.get('role') !== 'asprak' || row.asistenId !== uid ||
        izinId !== row.sesiId + '_' + row.praktikanUid) throw new HttpsError('permission-denied', 'Izin di luar kewenangan Anda.');
    const [session, kelas] = await tx.getAll(db.doc('sesi/' + row.sesiId), db.doc('kelas/' + row.kelasId));
    // Sesi selesai tetap menjadi tanggung jawab petugas yang tercatat, walaupun kelasnya sudah berpindah.
    if (session.get('asistenId') !== uid || session.get('kelasId') !== row.kelasId ||
        (kelas.get('asistenId') !== uid && !sessionFinished(session.data() ?? {}))) {
      throw new HttpsError('permission-denied', 'Kepemilikan sesi atau kelas sudah berubah.');
    }
    if (row.status === 'MENUNGGU') {
      if (session.get('status') === 'DIBATALKAN') {
        throw new HttpsError('failed-precondition', 'Sesi sudah dibatalkan sehingga izin tidak perlu diputuskan.');
      }
      tx.update(leave.ref, { status, diputuskanOleh: uid, waktuKeputusan: new Date().toISOString() });
    } else if (row.status !== status) {
      throw new HttpsError('failed-precondition', 'Pengajuan telah diputuskan.');
    }
    if (status !== 'DITERIMA' || !bill.exists || bill.get('waivedByLeave')) return;
    const paid = bill.get('statusPembayaran') === 'success';
    tx.update(bill.ref, { waivedByLeave: izinId, statusPembayaran: paid ? 'success' : 'waived',
      reviewRequired: paid, updatedAt: FieldValue.serverTimestamp() });
    // Asprak tidak dapat membaca tagihan. Penanda pada izin membuat tinjauan manual terlihat oleh tim.
    if (paid) tx.update(leave.ref, { perluTinjauanBayar: true });
  });
}
