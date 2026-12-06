import {
  collection,
  doc,
  getDoc,
  onSnapshot,
  query,
  where,
} from 'firebase/firestore';
import { mapFirebaseError } from '@/utils/firebaseError';
import { db } from '@/lib/firebase';
import type { Kelas, AppUser, Result } from '@/types';

// Kelas yang ditugaskan kepada Asprak. Pembuatan dan perubahan kelas dilakukan Aslab.
export function subscribeKelas(uid: string, onData: (rows: Kelas[]) => void, onError: (msg: string) => void) {
  return onSnapshot(query(collection(db, 'kelas'), where('asistenId', '==', uid)), snap => {
    onData(snap.docs.map(row => ({ ...row.data(), id: row.id }) as Kelas).filter(row => !row.archived));
  }, error => onError(mapFirebaseError(error)));
}

export type LokasiPraktikum = {
  id: string;
  nama: string;
  praktikum?: string;
  latitude?: number;
  longitude?: number;
  radiusMeters?: number;
  gracePeriodMinutes?: number;
  buildingCode?: string;
  pointType?: string;
  roomCenterVerified?: boolean;
  archived?: boolean;
};

export function subscribeLocations(onData: (rows: LokasiPraktikum[]) => void, onError: (message: string) => void) {
  return onSnapshot(collection(db, 'lokasiPraktikum'), snapshot => onData(snapshot.docs
    // Lab tanpa nama dilewati agar satu dokumen rusak tidak menjatuhkan layar yang memakai daftar ini.
    .filter(row => row.data().archived !== true && typeof row.data().nama === 'string')
    .map(row => ({ ...row.data(), id: row.id }) as LokasiPraktikum)
    .sort((a, b) => a.nama.localeCompare(b.nama, 'id'))), error => onError(mapFirebaseError(error)));
}

/** Profil diambil satu per satu: Asprak tidak boleh menelusuri daftar seluruh pengguna. */
export async function getPraktikanList(kelas: Kelas): Promise<Result<AppUser[]>> {
  try {
    const list: AppUser[] = [];
    for (let index = 0; index < kelas.pesertaUids.length; index += 20) {
      const rows = await Promise.all(kelas.pesertaUids.slice(index, index + 20)
        .map(uid => getDoc(doc(db, 'users', uid))));
      for (const row of rows) {
        const data = row.data();
        if (data?.role === 'praktikan' && typeof data.nama === 'string') list.push({ ...data, uid: row.id } as AppUser);
      }
    }
    return { ok: true, data: list.sort((a, b) => a.nama.localeCompare(b.nama, 'id')) };
  } catch (error) {
    return { ok: false, code: 'READ_FAILED', message: mapFirebaseError(error) };
  }
}
