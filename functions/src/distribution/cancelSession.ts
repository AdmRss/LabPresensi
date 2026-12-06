import { FieldValue, type Firestore } from 'firebase-admin/firestore';
import { HttpsError } from 'firebase-functions/v2/https';
import { isDocumentId } from '../notifications/types';
import { minuteOf, roster } from './access';
import { sessionFinished } from './sessionState';

const denied = () => new HttpsError('permission-denied', 'Sesi di luar kewenangan Anda.');

/**
 * Pembatalan sesi yang belum dibuka oleh Asprak yang memegang kelasnya. Sesi tidak dihapus: statusnya
 * menjadi DIBATALKAN, reservasi jadwal dilepas, dan daftar peserta disalin agar riwayat tetap terbaca.
 * Presensi, izin, tagihan, dan transaksi tidak diubah.
 */
export async function cancelSession(db: Firestore, uid: string | undefined, input: unknown) {
  if (!uid) throw new HttpsError('unauthenticated', 'Masuk sebagai Asprak.');
  if (!input || typeof input !== 'object' || !('sesiId' in input) || !isDocumentId(input.sesiId)
      || Object.keys(input).length !== 1) throw new HttpsError('invalid-argument', 'Permintaan pembatalan tidak valid.');
  const sesiId = input.sesiId;
  return db.runTransaction(async tx => {
    const [account, session] = await tx.getAll(db.doc('users/' + uid), db.doc('sesi/' + sesiId));
    const data = session.data();
    if (account.get('role') !== 'asprak' || !data || data.asistenId !== uid) throw denied();
    if (data.status === 'DIBATALKAN') return { id: sesiId, alreadyCancelled: true };
    if (data.archived || data.status !== 'BELUM_DIBUKA') {
      throw new HttpsError('failed-precondition', 'Hanya sesi yang belum dibuka yang dapat dibatalkan.');
    }
    if (sessionFinished(data)) {
      throw new HttpsError('failed-precondition', 'Jadwal sesi ini sudah berakhir sehingga tidak dapat dibatalkan.');
    }
    const kelas = await tx.get(db.doc('kelas/' + data.kelasId));
    if (!kelas.exists || kelas.get('asistenId') !== uid) throw denied();

    const attendance = await tx.get(db.collection('presensi').where('sesiId', '==', sesiId).limit(1));
    const bills = await tx.get(db.collection('tagihanDenda').where('sesiId', '==', sesiId).limit(1));
    const [assistant, snapshot] = await tx.getAll(db.doc('presensiAsisten/' + sesiId), db.doc('pesertaSesi/' + sesiId));
    if (!attendance.empty || !bills.empty || assistant.exists) {
      throw new HttpsError('failed-precondition', 'Sesi sudah memiliki presensi atau tagihan sehingga tidak dapat dibatalkan.');
    }
    const day = db.doc(`users/${uid}/jadwalSesi/${data.tanggal}`);
    const minutes: unknown = data.jadwalTerdaftar ? (await tx.get(day)).get('minutes') : undefined;

    const now = FieldValue.serverTimestamp();
    if (!snapshot.exists) {
      tx.create(snapshot.ref, { sesiId, kelasId: data.kelasId, asistenId: uid, praktikum: data.praktikum,
        pesertaUids: roster(kelas), direkamPada: now });
    }
    if (typeof minutes === 'string') {
      const start = minuteOf(data.jamMulai), end = minuteOf(data.jamSelesai);
      tx.set(day, { minutes: minutes.slice(0, start) + '0'.repeat(end - start) + minutes.slice(end),
        sesiId, updatedAt: now });
    }
    tx.update(session.ref, { status: 'DIBATALKAN', cancelledAt: now, cancelledBy: uid, jadwalTerdaftar: false });
    return { id: sesiId, alreadyCancelled: false };
  });
}
