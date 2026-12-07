import { FieldValue, type Firestore } from 'firebase-admin/firestore';
import { HttpsError } from 'firebase-functions/v2/https';
import { isDocumentId } from '../notifications/types';
import { classSessions, pendingFreeze, rejectOpenSession, requireAslab, requireCourse, roster, writeFreeze } from './access';

export const MAX_ENTRIES = 200;
export type EnrollStatus = 'added' | 'already' | 'conflict' | 'invalid' | 'blocked';
export type EnrollResult = { praktikanUid: string; kelasId: string; status: EnrollStatus; message: string };
type Entry = { praktikanUid: string; kelasId: string };

function parse(input: unknown): Entry[] {
  const entries = (input as { entries?: unknown })?.entries;
  if (!Array.isArray(entries) || !entries.length || entries.length > MAX_ENTRIES
      || !entries.every(row => row && isDocumentId(row.praktikanUid) && isDocumentId(row.kelasId))) {
    throw new HttpsError('invalid-argument', `Kirim 1 sampai ${MAX_ENTRIES} penempatan yang valid.`);
  }
  return entries.map(row => ({ praktikanUid: row.praktikanUid, kelasId: row.kelasId }));
}

/**
 * Menambahkan akun praktikan yang sudah terdaftar ke kelas. Tidak pernah membuat akun, mengubah profil,
 * atau memindahkan praktikan yang sudah berada di kelas lain pada mata kuliah yang sama.
 * Satu transaksi per kelas; aman diulang karena anggota yang sudah ada dilaporkan 'already'.
 */
export async function enrollPraktikan(db: Firestore, uid: string | undefined, input: unknown) {
  if (!uid) throw new HttpsError('unauthenticated', 'Masuk sebagai Aslab.');
  const entries = parse(input);
  const results: EnrollResult[] = [];
  for (const kelasId of new Set(entries.map(row => row.kelasId))) {
    const members = [...new Set(entries.filter(row => row.kelasId === kelasId).map(row => row.praktikanUid))];
    try {
      results.push(...await enrollClass(db, uid, kelasId, members));
    } catch (error) {
      if (!(error instanceof HttpsError) || error.code === 'unauthenticated') throw error;
      results.push(...members.map(praktikanUid =>
        ({ praktikanUid, kelasId, status: 'blocked' as const, message: error.message })));
    }
  }
  return { results };
}

function enrollClass(db: Firestore, uid: string, kelasId: string, members: string[]) {
  return db.runTransaction(async tx => {
    const courses = await requireAslab(tx, db, uid);
    const kelas = await tx.get(db.doc('kelas/' + kelasId));
    if (!kelas.exists || kelas.get('archived')) throw new HttpsError('failed-precondition', 'Kelas aktif tidak ditemukan.');
    requireCourse(courses, kelas.get('praktikum'));
    // Membaca seluruh kelas mata kuliah juga menyerialkan dua penempatan yang bersamaan.
    const siblings = (await tx.get(db.collection('kelas').where('praktikum', '==', kelas.get('praktikum'))))
      .docs.filter(row => row.id !== kelasId && !row.get('archived'));
    const profiles = await tx.getAll(...members.map(id => db.doc('users/' + id)));
    const current = roster(kelas);
    const added: string[] = [];
    const results: EnrollResult[] = members.map((praktikanUid, index) => {
      const row = (status: EnrollStatus, message: string) => ({ praktikanUid, kelasId, status, message });
      if (profiles[index].get('role') !== 'praktikan') return row('invalid', 'Akun praktikan terdaftar tidak ditemukan.');
      if (current.includes(praktikanUid)) return row('already', 'Sudah terdaftar di kelas ini.');
      const other = siblings.find(item => roster(item).includes(praktikanUid));
      if (other) return row('conflict', `Sudah terdaftar di kelas ${other.get('nama')}. Gunakan menu Pindah.`);
      added.push(praktikanUid);
      return row('added', 'Ditambahkan.');
    });
    if (!added.length) return results;
    const sessions = await classSessions(tx, db, kelasId);
    rejectOpenSession(sessions);
    const freeze = await pendingFreeze(tx, db, kelas, sessions);
    writeFreeze(tx, db, freeze, FieldValue.serverTimestamp());
    tx.update(kelas.ref, { pesertaUids: [...current, ...added] });
    return results;
  });
}
