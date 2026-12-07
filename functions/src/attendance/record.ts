import { FieldValue, type Firestore } from 'firebase-admin/firestore';
import { HttpsError } from 'firebase-functions/v2/https';
import { isDocumentId } from '../notifications/types';
import { inspectLocation, validLabArea } from './geo';

export async function recordAttendance(db: Firestore, uid: string | undefined, input: unknown) {
  if (!uid) throw new HttpsError('unauthenticated', 'Masuk sebagai praktikan untuk presensi.');
  if (!input || typeof input !== 'object' || !('sesiId' in input) || !isDocumentId(input.sesiId)
      || !('sample' in input) || !input.sample || typeof input.sample !== 'object') {
    throw new HttpsError('invalid-argument', 'Sesi dan sampel lokasi wajib diisi.');
  }
  const { sesiId, sample } = input;
  if (!('latitude' in sample && typeof sample.latitude === 'number' &&
        'longitude' in sample && typeof sample.longitude === 'number' &&
        'timestamp' in sample && typeof sample.timestamp === 'number' &&
        'accuracyMeters' in sample && typeof sample.accuracyMeters === 'number')) {
    throw new HttpsError('invalid-argument', 'Sampel GPS tidak lengkap.');
  }
  const point = { latitude: sample.latitude, longitude: sample.longitude,
    accuracyMeters: sample.accuracyMeters, timestamp: sample.timestamp };
  const id = sesiId + '_' + uid;
  return db.runTransaction(async tx => {
    const [account, session] = await tx.getAll(db.doc('users/' + uid), db.doc('sesi/' + sesiId));
    const s = session.data();
    if (account.get('role') !== 'praktikan') throw new HttpsError('permission-denied', 'Akses praktikan diperlukan.');
    if (!s || s.archived || s.status !== 'DIBUKA') throw new HttpsError('failed-precondition', 'Sesi belum atau sudah ditutup.');
    if (!isDocumentId(s.kelasId) || !isDocumentId(s.lokasiId)) {
      throw new HttpsError('failed-precondition', 'Kelas atau lokasi lab belum dikonfigurasi.');
    }
    const [kelas, location, leave, prior, snapshot] = await tx.getAll(db.doc('kelas/' + s.kelasId),
      db.doc('lokasiPraktikum/' + s.lokasiId), db.doc('izin/' + id), db.doc('presensi/' + id),
      db.doc('pesertaSesi/' + sesiId));
    // Salinan peserta sesi berlaku bila ada; sesi lama yang dibuka sebelumnya memakai daftar kelas.
    const roster = (snapshot.exists ? snapshot : kelas).get('pesertaUids');
    if (!kelas.exists || kelas.get('archived') || kelas.get('asistenId') !== s.asistenId ||
        !Array.isArray(roster) || !roster.includes(uid)) {
      throw new HttpsError('permission-denied', 'Anda bukan peserta kelas aktif ini.');
    }
    if (leave.get('status') === 'DITERIMA') throw new HttpsError('failed-precondition', 'Tidak hadir dengan izin');
    if (prior.exists) throw new HttpsError('already-exists', 'Presensi sudah tercatat.');
    const lab = location.data();
    if (lab?.archived || !validLabArea(lab)) throw new HttpsError('failed-precondition', 'Konfigurasi lokasi lab belum lengkap.');
    let check;
    try { check = inspectLocation(point, lab); }
    catch (error) { throw new HttpsError('invalid-argument', (error as Error).message); }
    if (!check.inside) throw new HttpsError('out-of-range', 'Posisi di luar radius lab.');
    tx.create(prior.ref, { id, sesiId, kelasId: s.kelasId, praktikum: s.praktikum, tanggal: s.tanggal, asistenId: s.asistenId, praktikanUid: uid,
      nama: account.get('nama'), nim: account.get('nim'), recordedAt: FieldValue.serverTimestamp(),
      lokasiId: location.id, distanceMeters: check.distanceMeters, accuracyMeters: point.accuracyMeters,
      effectiveRadiusMeters: lab.radiusMeters });
    return { distanceMeters: check.distanceMeters };
  });
}
