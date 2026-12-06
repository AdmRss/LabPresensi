import type { DocumentData, DocumentSnapshot, Firestore, QueryDocumentSnapshot, Transaction } from 'firebase-admin/firestore';
import { HttpsError } from 'firebase-functions/v2/https';
import { sessionFinished } from './sessionState';

/** Memastikan pemanggil adalah Aslab dan mengembalikan mata kuliah tanggung jawabnya. */
export async function requireAslab(tx: Transaction, db: Firestore, uid: string | undefined): Promise<string[]> {
  if (!uid) throw new HttpsError('unauthenticated', 'Masuk sebagai Aslab.');
  const [actor, scope] = await tx.getAll(db.doc('users/' + uid), db.doc('lingkupAslab/' + uid));
  if (actor.get('role') !== 'aslab') throw new HttpsError('permission-denied', 'Akses Aslab diperlukan.');
  const courses: unknown = scope.get('praktikum');
  return Array.isArray(courses) ? courses.filter((row): row is string => typeof row === 'string') : [];
}

export function requireCourse(courses: string[], praktikum: unknown) {
  if (typeof praktikum !== 'string' || !courses.includes(praktikum)) {
    throw new HttpsError('permission-denied', 'Kelas di luar mata kuliah tanggung jawab Anda.');
  }
}

export function sessionLabel(session: DocumentData) {
  return `${session.praktikum} ${session.kelasNama} (${session.tanggal} ${session.jamMulai}–${session.jamSelesai})`;
}

export const roster = (kelas: DocumentSnapshot): string[] => kelas.get('pesertaUids') ?? [];

export async function classSessions(tx: Transaction, db: Firestore, kelasId: string) {
  return (await tx.get(db.collection('sesi').where('kelasId', '==', kelasId)))
    .docs.filter(row => !row.get('archived'));
}

export function rejectOpenSession(sessions: QueryDocumentSnapshot[]) {
  const open = sessions.find(row => row.get('status') === 'DIBUKA');
  if (open) {
    throw new HttpsError('failed-precondition',
      `Sesi ${sessionLabel(open.data())} masih dibuka. Minta Asprak menutupnya sebelum mengubah distribusi.`);
  }
}

export type Freeze = { session: QueryDocumentSnapshot; uids: string[] };

/**
 * Daftar peserta sesi selesai yang belum disalin. Dibaca sebelum daftar kelas berubah
 * agar rekap lama tidak ikut berubah.
 */
export async function pendingFreeze(tx: Transaction, db: Firestore, kelas: DocumentSnapshot,
  sessions: QueryDocumentSnapshot[]): Promise<Freeze[]> {
  const result: Freeze[] = [];
  for (const session of sessions) {
    if (!sessionFinished(session.data())) continue;
    // Sesi tertutup yang petugasnya sudah berbeda sejak sebelum salinan ada tidak ditebak pesertanya.
    if (session.get('status') === 'DITUTUP' && session.get('asistenId') !== kelas.get('asistenId')) continue;
    if ((await tx.get(db.doc('pesertaSesi/' + session.id))).exists) continue;
    const attended = await tx.get(db.collection('presensi').where('sesiId', '==', session.id));
    const leave = await tx.get(db.collection('izin').where('sesiId', '==', session.id));
    result.push({ session, uids: [...new Set<string>([...roster(kelas),
      ...attended.docs.map(row => row.get('praktikanUid')),
      ...leave.docs.filter(row => row.get('status') === 'DITERIMA').map(row => row.get('praktikanUid'))])] });
  }
  return result;
}

export function writeFreeze(tx: Transaction, db: Firestore, rows: Freeze[], recordedAt: unknown) {
  for (const { session, uids } of rows) {
    tx.create(db.doc('pesertaSesi/' + session.id), { sesiId: session.id, kelasId: session.get('kelasId'),
      asistenId: session.get('asistenId'), praktikum: session.get('praktikum'), pesertaUids: uids, direkamPada: recordedAt });
  }
}

export function minuteOf(clock: string) {
  return Number(clock.slice(0, 2)) * 60 + Number(clock.slice(3, 5));
}
