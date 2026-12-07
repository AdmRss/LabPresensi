import {
  collection,
  getDocs,
  onSnapshot,
  query,
  where,
  type DocumentData,
  type Unsubscribe,
} from 'firebase/firestore';

import { ownSessionQuery } from './submission';
import { mapCallableError } from '@/utils/firebaseError';
import { getFunctions, httpsCallable } from 'firebase/functions';
import type { LocationSample } from '@/features/attendance/services/locationService';
import { app, auth, db } from '@/lib/firebase';
import type { AppUser, Kelas, Presensi, Result, Sesi } from '@/types';

function readSessions(data: DocumentData[]): Sesi[] {
  return data.map((item) => item as Sesi);
}

export function sortSessions(sessions: Sesi[]): Sesi[] {
  return [...sessions].sort((a, b) =>
    `${a.tanggal}T${a.jamMulai}`.localeCompare(`${b.tanggal}T${b.jamMulai}`),
  );
}

/**
 * Subscribes to the student's classes and replaces session listeners whenever
 * the class membership changes. Each class snapshot is replaced as a whole so
 * deleted sessions cannot remain in local state.
 */
export function subscribeToStudentSessions(
  uid: string,
  onSessions: (sessions: Sesi[]) => void,
  onError: (error: unknown) => void,
  onLoadingChange: (loading: boolean) => void,
  onClasses?: (classes: Kelas[]) => void,
  onClassCache?: (fromCache: boolean) => void,
): Unsubscribe {
  let sessionUnsubscribes: Unsubscribe[] = [];
  let generation = 0;
  let membership: string[] | undefined;

  const unsubscribeClasses = onSnapshot(
    query(collection(db, 'kelas'), where('pesertaUids', 'array-contains', uid)),
    { includeMetadataChanges: true },
    (classSnapshot) => {
      onClassCache?.(classSnapshot.metadata.fromCache);
      const classes = classSnapshot.docs.map(item => ({ ...item.data() as Kelas, id: item.id }))
        .filter(kelas => !kelas.archived);
      onClasses?.(classes);
      const classIds = classes.map(kelas => kelas.id);
      if (membership && membership.length === classIds.length &&
          membership.every((id, index) => id === classIds[index])) return;
      membership = classIds;
      generation += 1;
      const currentGeneration = generation;
      sessionUnsubscribes.forEach(unsubscribe => unsubscribe());
      sessionUnsubscribes = [];
      onLoadingChange(classIds.length > 0);
      onSessions([]);

      if (classIds.length === 0) return;

      // Satu listener per kelas: Rules memeriksa keanggotaan untuk tiap kelas yang diminta.
      const sessionsByClass = new Map<string, Sesi[]>();
      classIds.forEach(kelasId => {
        const unsubscribe = onSnapshot(
          query(collection(db, 'sesi'), where('kelasId', '==', kelasId)),
          (sessionSnapshot) => {
            if (currentGeneration !== generation) return;
            sessionsByClass.set(kelasId, readSessions(sessionSnapshot.docs.map(item => ({ ...item.data(), id: item.id }))).filter(row => !row.archived));
            onSessions(sortSessions([...sessionsByClass.values()].flat()));
            if (sessionsByClass.size === classIds.length) onLoadingChange(false);
          },
          error => { if (currentGeneration === generation) onError(error); },
        );
        sessionUnsubscribes.push(unsubscribe);
      });
    },
    onError,
  );

  return () => {
    generation += 1;
    unsubscribeClasses();
    sessionUnsubscribes.forEach((unsubscribe) => unsubscribe());
  };
}

export async function createPresensi(sesiId: string, user: AppUser, sample: LocationSample): Promise<Result<{ distanceMeters: number }>> {
  if (auth.currentUser?.uid !== user.uid || user.role !== 'praktikan') {
    return { ok: false, code: 'INVALID_USER', message: 'Masuk sebagai praktikan untuk presensi.' };
  }
  const submit = httpsCallable<{ sesiId: string; sample: LocationSample }, { distanceMeters: number }>(
    getFunctions(app, 'us-central1'), 'submitAttendance');
  try {
    return { ok: true, data: (await submit({ sesiId, sample })).data };
  } catch (error) {
    const code = (error as { code?: string }).code ?? 'ATTENDANCE_FAILED';
    return { ok: false, code, message: mapCallableError(error) };
  }
}

export function subscribeToPresensi(
  sesiId: string,
  uid: string,
  onPresensi: (presensi: Presensi | null, pending: boolean) => void,
  onError: (error: unknown) => void,
): Unsubscribe {
  return onSnapshot(ownSessionQuery('presensi', uid, sesiId), { includeMetadataChanges: true }, snapshot => {
    const row = snapshot.docs[0];
    onPresensi(row && !row.metadata.hasPendingWrites ? readPresensi(row.data()) : null,
      snapshot.metadata.hasPendingWrites);
  }, onError);
}

export function readPresensi(data: DocumentData): Presensi {
  const serverTime = data.recordedAt?.toDate?.();
  return { ...data, timestamp: serverTime?.toISOString() ?? data.timestamp } as Presensi;
}

export async function getStudentClasses(uid: string): Promise<Kelas[]> {
  const snapshot = await getDocs(query(collection(db, 'kelas'), where('pesertaUids', 'array-contains', uid)));
  return snapshot.docs.map(row => row.data() as Kelas).filter(row => !row.archived);
}
