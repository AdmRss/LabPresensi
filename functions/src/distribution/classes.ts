import { FieldValue, type DocumentData, type Firestore, type Transaction } from 'firebase-admin/firestore';
import { HttpsError } from 'firebase-functions/v2/https';
import { isDocumentId } from '../notifications/types';
import { classSessions, minuteOf, pendingFreeze, rejectOpenSession, requireAslab, requireCourse, sessionLabel,
  writeFreeze } from './access';
import { sessionFinished } from './sessionState';

type Request =
  | { action: 'createClass'; praktikum: string; nama: string; lokasiId: string }
  | { action: 'updateClass'; kelasId: string; nama: string; lokasiId: string }
  | { action: 'archiveClass'; kelasId: string }
  | { action: 'archiveLab'; lokasiId: string };

const nameKey = (value: string) => value.trim().replace(/\s+/g, ' ').toLowerCase();

function parse(input: unknown): Request {
  const data = (input ?? {}) as Record<string, unknown>;
  const name = typeof data.nama === 'string' ? data.nama.trim().replace(/\s+/g, ' ') : '';
  const named = name.length > 0 && name.length <= 60;
  switch (data.action) {
    case 'createClass':
      if (named && isDocumentId(data.praktikum) && isDocumentId(data.lokasiId)) {
        return { action: data.action, praktikum: data.praktikum, nama: name, lokasiId: data.lokasiId };
      }
      break;
    case 'updateClass':
      if (named && isDocumentId(data.kelasId) && isDocumentId(data.lokasiId)) {
        return { action: data.action, kelasId: data.kelasId, nama: name, lokasiId: data.lokasiId };
      }
      break;
    case 'archiveClass':
      if (isDocumentId(data.kelasId)) return { action: data.action, kelasId: data.kelasId };
      break;
    case 'archiveLab':
      if (isDocumentId(data.lokasiId)) return { action: data.action, lokasiId: data.lokasiId };
      break;
  }
  throw new HttpsError('invalid-argument', 'Data kelas atau lab tidak valid. Nama kelas 1 sampai 60 karakter.');
}

async function checkLab(tx: Transaction, db: Firestore, lokasiId: string, praktikum: string) {
  const lab = await tx.get(db.doc('lokasiPraktikum/' + lokasiId));
  if (!lab.exists || lab.get('archived') || lab.get('praktikum') !== praktikum) {
    throw new HttpsError('failed-precondition', 'Laboratorium harus lab aktif pada mata kuliah ini.');
  }
}

async function checkName(tx: Transaction, db: Firestore, praktikum: string, nama: string, except?: string) {
  const rows = await tx.get(db.collection('kelas').where('praktikum', '==', praktikum));
  if (rows.docs.some(row => row.id !== except && !row.get('archived') && nameKey(row.get('nama') ?? '') === nameKey(nama))) {
    throw new HttpsError('already-exists', `Kelas ${nama} sudah ada pada ${praktikum}.`);
  }
}

async function ownClass(tx: Transaction, db: Firestore, courses: string[], kelasId: string) {
  const kelas = await tx.get(db.doc('kelas/' + kelasId));
  if (!kelas.exists || kelas.get('archived')) throw new HttpsError('failed-precondition', 'Kelas aktif tidak ditemukan.');
  requireCourse(courses, kelas.get('praktikum'));
  return kelas;
}

/** Administrasi kelas dan lab oleh Aslab. Riwayat tidak dihapus: kelas dan lab hanya diarsipkan. */
export async function manageClass(db: Firestore, uid: string | undefined, input: unknown) {
  if (!uid) throw new HttpsError('unauthenticated', 'Masuk sebagai Aslab.');
  const request = parse(input);
  return db.runTransaction(async tx => {
    const courses = await requireAslab(tx, db, uid);
    if (request.action === 'createClass') {
      requireCourse(courses, request.praktikum);
      const offering = await tx.get(db.doc('penyelenggaraan/' + request.praktikum));
      if (offering.get('aktif') !== true) {
        throw new HttpsError('failed-precondition', 'Buka penyelenggaraan praktikum ini sebelum membuat kelas.');
      }
      await checkLab(tx, db, request.lokasiId, request.praktikum);
      await checkName(tx, db, request.praktikum, request.nama);
      const ref = db.collection('kelas').doc();
      tx.create(ref, { id: ref.id, nama: request.nama, praktikum: request.praktikum, lokasiId: request.lokasiId,
        asistenId: '', pesertaUids: [], createdBy: uid, createdAt: new Date().toISOString() });
      return { id: ref.id };
    }
    if (request.action === 'updateClass') {
      const kelas = await ownClass(tx, db, courses, request.kelasId);
      await checkLab(tx, db, request.lokasiId, kelas.get('praktikum'));
      await checkName(tx, db, kelas.get('praktikum'), request.nama, kelas.id);
      tx.update(kelas.ref, { nama: request.nama, lokasiId: request.lokasiId });
      return { id: kelas.id };
    }
    if (request.action === 'archiveClass') return archiveClass(tx, db, courses, request.kelasId);
    return archiveLab(tx, db, courses, request.lokasiId);
  });
}

async function archiveClass(tx: Transaction, db: Firestore, courses: string[], kelasId: string) {
  const kelas = await ownClass(tx, db, courses, kelasId);
  const sessions = await classSessions(tx, db, kelasId);
  rejectOpenSession(sessions);
  const freeze = await pendingFreeze(tx, db, kelas, sessions);
  const upcoming = sessions.filter(row => !sessionFinished(row.data()));
  const days = new Map<string, { sesiId: string; minutes: string }>();
  for (const session of upcoming) {
    if (!session.get('jadwalTerdaftar')) continue;
    const path = `users/${session.get('asistenId')}/jadwalSesi/${session.get('tanggal')}`;
    let day = days.get(path);
    if (!day) {
      const minutes: unknown = (await tx.get(db.doc(path))).get('minutes');
      if (typeof minutes !== 'string') continue;
      day = { sesiId: session.id, minutes };
      days.set(path, day);
    }
    const start = minuteOf(session.get('jamMulai')), end = minuteOf(session.get('jamSelesai'));
    day.minutes = day.minutes.slice(0, start) + '0'.repeat(end - start) + day.minutes.slice(end);
    day.sesiId = session.id;
  }
  const offering = await tx.get(db.doc('penyelenggaraan/' + kelas.get('praktikum')));
  const mapping: DocumentData = offering.get('pemetaanKelas') ?? {};
  const kept = Object.fromEntries(Object.entries(mapping).filter(([, target]) => target !== kelasId));

  const now = FieldValue.serverTimestamp();
  writeFreeze(tx, db, freeze, now);
  for (const session of upcoming) tx.update(session.ref, { archived: true });
  for (const [path, day] of days) tx.set(db.doc(path), { ...day, updatedAt: now });
  if (offering.exists && Object.keys(kept).length !== Object.keys(mapping).length) {
    tx.update(offering.ref, { pemetaanKelas: kept });
  }
  tx.update(kelas.ref, { archived: true });
  return { id: kelasId, cancelledSessions: upcoming.length };
}

async function archiveLab(tx: Transaction, db: Firestore, courses: string[], lokasiId: string) {
  const lab = await tx.get(db.doc('lokasiPraktikum/' + lokasiId));
  if (!lab.exists || lab.get('archived')) throw new HttpsError('failed-precondition', 'Lab aktif tidak ditemukan.');
  requireCourse(courses, lab.get('praktikum'));
  const classes = await tx.get(db.collection('kelas').where('lokasiId', '==', lokasiId));
  const user = classes.docs.find(row => !row.get('archived'));
  if (user) {
    throw new HttpsError('failed-precondition', `Lab masih dipakai kelas ${user.get('nama')}. Ganti lab kelas itu terlebih dahulu.`);
  }
  const sessions = await tx.get(db.collection('sesi').where('lokasiId', '==', lokasiId));
  const pending = sessions.docs.find(row => !row.get('archived') && !sessionFinished(row.data()));
  if (pending) {
    throw new HttpsError('failed-precondition', `Lab masih dipakai sesi ${sessionLabel(pending.data())}.`);
  }
  tx.update(lab.ref, { archived: true });
  return { id: lokasiId };
}
