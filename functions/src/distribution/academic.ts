import { FieldValue, type Firestore } from 'firebase-admin/firestore';
import { HttpsError } from 'firebase-functions/v2/https';
import { isDocumentId } from '../notifications/types';
import { requireAslab } from './access';

export const ACADEMIC_CLASSES = ['A', 'B', 'C', 'D', 'E'] as const;
export type AcademicResult = { praktikanUid: string; status: 'updated' | 'same' | 'differs' | 'invalid'; current: string | null };
type Entry = { praktikanUid: string; kelasAkademik: string };

/**
 * Kelas akademik adalah data institusi pada profil praktikan, terpisah dari kelas praktikum.
 * Nilai yang sudah ada hanya diganti bila Aslab memintanya secara eksplisit.
 */
export async function setAcademicClass(db: Firestore, uid: string | undefined, input: unknown) {
  if (!uid) throw new HttpsError('unauthenticated', 'Masuk sebagai Aslab.');
  const data = (input ?? {}) as { entries?: Entry[]; overwrite?: unknown };
  if (!Array.isArray(data.entries) || !data.entries.length || data.entries.length > 200
      || !data.entries.every(row => row && isDocumentId(row.praktikanUid)
        && (ACADEMIC_CLASSES as readonly string[]).includes(row.kelasAkademik))
      || new Set(data.entries.map(row => row.praktikanUid)).size !== data.entries.length) {
    throw new HttpsError('invalid-argument', 'Data kelas akademik tidak valid.');
  }
  const entries = data.entries;
  const overwrite = data.overwrite === true;
  return db.runTransaction(async tx => {
    const courses = await requireAslab(tx, db, uid);
    if (!courses.length) throw new HttpsError('permission-denied', 'Anda belum memiliki mata kuliah tanggung jawab.');
    const profiles = await tx.getAll(...entries.map(row => db.doc('users/' + row.praktikanUid)));
    const results: AcademicResult[] = entries.map((entry, index) => {
      const profile = profiles[index];
      const current: string | null = profile.get('kelasAkademik') ?? null;
      const row = (status: AcademicResult['status']) => ({ praktikanUid: entry.praktikanUid, status, current });
      if (profile.get('role') !== 'praktikan') return row('invalid');
      if (current === entry.kelasAkademik) return row('same');
      if (current && !overwrite) return row('differs');
      tx.update(profile.ref, { kelasAkademik: entry.kelasAkademik, kelasAkademikOleh: uid,
        kelasAkademikPada: FieldValue.serverTimestamp() });
      return row('updated');
    });
    return { results };
  });
}
