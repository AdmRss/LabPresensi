import {
  collection,
  doc,
  getDoc,
  onSnapshot,
  query,
  setDoc,
  where,
  type Unsubscribe,
} from 'firebase/firestore';

import { confirmedDuplicate } from '@/features/jadwal/services/submission';
import { subscribeToStudentSessions } from '@/features/jadwal/services/jadwalService';
import { plannedStartPassed } from '@/features/kelola/sessionClock';
import { getFunctions, httpsCallable } from 'firebase/functions';
import { app, auth, db } from '@/lib/firebase';
import type { AnalisisIzin, AppUser, Izin, Kelas, Result, Sesi } from '@/types';
import { mapCallableError } from '@/utils/firebaseError';

export function subscribeToEligibleSessions(
  uid: string,
  onSessions: (sessions: Sesi[]) => void,
  onError: (error: unknown) => void,
  onLoadingChange: (loading: boolean) => void,
  onClassCache?: (fromCache: boolean) => void,
  onCancelled?: (sesiIds: string[]) => void,
): Unsubscribe {
  return subscribeToStudentSessions(uid, rows => {
    onCancelled?.(rows.filter(row => row.status === 'DIBATALKAN').map(row => row.id));
    onSessions(rows.filter(row => row.status === 'BELUM_DIBUKA'));
  }, onError, onLoadingChange, undefined, onClassCache);
}

export function subscribeToMyIzin(
  uid: string,
  onRequests: (requests: Izin[]) => void,
  onError: (error: unknown) => void,
): Unsubscribe {
  return onSnapshot(
    query(collection(db, 'izin'), where('praktikanUid', '==', uid)),
    { includeMetadataChanges: true },
    (snapshot) => {
      if (snapshot.metadata.hasPendingWrites) return;
      onRequests(
        snapshot.docs
          .map((item) => item.data() as Izin)
          .sort((a, b) => String(b.createdAt ?? '').localeCompare(String(a.createdAt ?? ''))),
      );
    },
    onError,
  );
}

export function validReason(alasan: string) {
  const length = Array.from(alasan.trim()).length;
  return length >= 10 && length <= 500;
}

/** Analisis AI dijalankan backend setelah pengajuan tersimpan, sehingga kegagalannya tidak menghalangi. */
export async function submitIzin(sesi: Sesi, user: AppUser, alasan: string): Promise<Result<Izin>> {
  alasan = alasan.trim();
  if (!validReason(alasan)) {
    return { ok: false, code: 'INVALID_REASON', message: 'Alasan harus berisi 10 sampai 500 karakter.' };
  }
  // Rules hanya mengizinkan peserta membaca kelasnya.
  const kelasSnapshot = await getDoc(doc(db, 'kelas', sesi.kelasId)).catch(error => {
    if ((error as { code?: string })?.code === 'permission-denied') return null;
    throw error;
  });
  const kelas = kelasSnapshot?.exists() ? (kelasSnapshot.data() as Kelas) : null;
  if (!kelas || kelas.archived || !kelas.pesertaUids.includes(user.uid)) {
    return { ok: false, code: 'NOT_MEMBER', message: 'Anda bukan peserta kelas sesi ini.' };
  }
  if (sesi.archived || sesi.status !== 'BELUM_DIBUKA' || plannedStartPassed(sesi)) {
    return { ok: false, code: 'SESSION_NOT_AVAILABLE', message: 'Izin hanya dapat diajukan sebelum jam mulai dan sebelum sesi dibuka.' };
  }

  const izinId = `${sesi.id}_${user.uid}`;
  const izinRef = doc(db, 'izin', izinId);
  const data: Izin = {
    id: izinId,
    sesiId: sesi.id,
    kelasId: sesi.kelasId,
    asistenId: sesi.asistenId,
    praktikanUid: user.uid,
    nama: user.nama,
    nim: user.nim ?? '',
    sesiLabel: `${sesi.praktikum} - ${sesi.tanggal}`,
    alasan,
    status: 'MENUNGGU',
    diputuskanOleh: null,
    waktuKeputusan: null,
    createdAt: new Date().toISOString(),
  };
  try {
    await setDoc(izinRef, data);
  } catch (error) {
    if (await confirmedDuplicate(error, 'izin', izinId)) {
      return { ok: false, code: 'ALREADY_EXISTS', message: 'Pengajuan izin untuk sesi ini sudah ada.' };
    }
    throw error;
  }
  return { ok: true, data };
}

export function subscribeToAsistenIzin(
  uid: string,
  onRequests: (requests: Izin[]) => void,
  onError: (error: unknown) => void,
): Unsubscribe {
  return onSnapshot(
    query(collection(db, 'izin'), where('asistenId', '==', uid)),
    { includeMetadataChanges: true },
    (snapshot) => {
      if (snapshot.metadata.hasPendingWrites) return;
      onRequests(
        snapshot.docs
          .map((item) => item.data() as Izin)
          .sort((a, b) => String(b.createdAt ?? '').localeCompare(String(a.createdAt ?? ''))),
      );
    },
    onError,
  );
}

/** Hanya Asprak yang ditugaskan dapat membaca hasil analisis. `null` berarti belum tersedia. */
export function subscribeAnalysis(
  izinId: string,
  onData: (analysis: AnalisisIzin | null) => void,
  onError: (error: unknown) => void,
): Unsubscribe {
  return onSnapshot(doc(db, 'analisisIzin', izinId),
    snapshot => onData(snapshot.exists() ? (snapshot.data() as AnalisisIzin) : null), onError);
}

export async function decideIzin(
  request: Izin,
  uid: string,
  status: 'DITERIMA' | 'DITOLAK',
): Promise<Result> {
  if (request.status !== 'MENUNGGU') {
    return { ok: false, code: 'ALREADY_DECIDED', message: 'Pengajuan ini sudah diputuskan.' };
  }

  if (auth.currentUser?.uid !== uid) return { ok: false, code: 'INVALID_USER', message: 'Akun telah berubah.' };
  try {
    await httpsCallable(getFunctions(app, 'us-central1'), 'decidePermission')({ izinId: request.id, status });
    return { ok: true, data: undefined };
  } catch (error) {
    return { ok: false, code: 'DECISION_FAILED', message: mapCallableError(error) };
  }
}
