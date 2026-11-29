import {
  collection,
  doc,
  serverTimestamp,
  getDocs,
  getDocFromServer,
  onSnapshot,
  query,
  runTransaction,
  where,
  type DocumentData,
  type Unsubscribe,
} from 'firebase/firestore';

import { confirmedDuplicate, ownSessionQuery } from './submission';
import { effectiveSessionStatus } from '@/features/kelola/sessionClock';
import { getCurrentLocation } from '@/features/attendance/services/locationService';
import { validateLocationSample } from '@/features/attendance/utils/locationValidation';
import { calculateDistanceMeters, validateCoordinates } from '@/features/attendance/utils/distance';
import { getEffectiveAttendanceRadius, GPS_ACCURACY_THRESHOLD_METERS } from '@/features/attendance/utils/geofence';
import { auth, db } from '@/lib/firebase';
import type { AppUser, Kelas, Presensi, Result, Sesi } from '@/types';

const SESSION_QUERY_BATCH_SIZE = 30;

function chunks<T>(items: T[], size: number): T[][] {
  const result: T[][] = [];
  for (let index = 0; index < items.length; index += size) {
    result.push(items.slice(index, index + size));
  }
  return result;
}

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
 * the class membership changes. Each batch snapshot is replaced as a whole so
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

      const sessionsByBatch = new Map<number, Sesi[]>();
      const batches = chunks(classIds, SESSION_QUERY_BATCH_SIZE);
      const completedBatchIndexes = new Set<number>();

      batches.forEach((batch, batchIndex) => {
        const unsubscribe = onSnapshot(
          query(collection(db, 'sesi'), where('kelasId', 'in', batch)),
          (sessionSnapshot) => {
            if (currentGeneration !== generation) return;
            sessionsByBatch.set(batchIndex, readSessions(sessionSnapshot.docs.map(item => ({ ...item.data(), id: item.id }))).filter(row => !row.archived));
            const sessions = sortSessions(
              [...sessionsByBatch.values()].flatMap((batchSessions) => batchSessions),
            );
            onSessions(sessions);
            completedBatchIndexes.add(batchIndex);
            if (completedBatchIndexes.size === batches.length) onLoadingChange(false);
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

export async function createPresensi(
  sesi: Sesi,
  user: AppUser,
): Promise<Result<Presensi>> {
  if (auth.currentUser?.uid !== user.uid || user.role !== 'PRAKTIKAN') {
    return { ok: false, code: 'INVALID_USER', message: 'Presensi hanya dapat dilakukan oleh praktikan yang login.' };
  }
  try {
    const latestSessionSnapshot = await getDocFromServer(doc(db, 'sesi', sesi.id));
    if (!latestSessionSnapshot.exists()) {
      return { ok: false, code: 'SESSION_NOT_FOUND', message: 'Sesi praktikum tidak ditemukan.' };
    }
    const latestSession = { ...latestSessionSnapshot.data(), id: latestSessionSnapshot.id } as Sesi;
    if (latestSession.archived || effectiveSessionStatus(latestSession) !== 'DIBUKA') {
      return { ok: false, code: 'SESSION_NOT_OPEN', message: 'Presensi hanya tersedia saat sesi dibuka.' };
    }
    const kelasSnapshot = await getDocFromServer(doc(db, 'kelas', latestSession.kelasId));
    const kelas = kelasSnapshot.data() as Kelas | undefined;
    if (!kelas || kelas.archived || !kelas.pesertaUids?.includes(user.uid)) {
      return { ok: false, code: 'NOT_MEMBER', message: 'Anda tidak terdaftar pada kelas sesi ini.' };
    }

    const locationId = latestSession.lokasiId;
    if (!locationId) {
      return { ok: false, code: 'LAB_LOCATION_MISSING', message: 'Koordinat laboratorium resmi belum tersedia.' };
    }
    const labSnapshot = await getDocFromServer(doc(db, 'lokasiPraktikum', locationId));
    const lab = labSnapshot.data() as
      | { archived?: boolean; latitude?: number; longitude?: number; radiusMeters?: number }
      | undefined;
    if (!labSnapshot.exists() || !lab || lab.archived ||
        !Number.isFinite(lab.latitude) || !Number.isFinite(lab.longitude)) {
      return { ok: false, code: 'LAB_LOCATION_MISSING', message: 'Koordinat laboratorium resmi tidak valid.' };
    }

    const sample = await getCurrentLocation();
    const locationValidation = validateLocationSample(sample, {
      maxAccuracyMeters: GPS_ACCURACY_THRESHOLD_METERS,
      maxAgeMs: 60_000,
    });
    if (!locationValidation.valid) {
      return { ok: false, code: 'LOCATION_INVALID', message: locationValidation.reason ?? 'Lokasi perangkat belum valid.' };
    }

    const labLatitude = lab.latitude as number;
    const labLongitude = lab.longitude as number;
    validateCoordinates({ latitude: labLatitude, longitude: labLongitude });
    const effectiveRadius = getEffectiveAttendanceRadius(lab.radiusMeters);
    const distanceMeters = calculateDistanceMeters(
      { latitude: sample.latitude, longitude: sample.longitude },
      { latitude: labLatitude, longitude: labLongitude },
    );
    if (distanceMeters > effectiveRadius) {
      return {
        ok: false,
        code: 'OUTSIDE_RADIUS',
        message: `Anda berada ${Math.round(distanceMeters)} m dari laboratorium. Radius maksimal ${Math.round(effectiveRadius)} m.`,
      };
    }

    const presensiId = `${latestSession.id}_${user.uid}`;
    const presensiRef = doc(db, 'presensi', presensiId);
    const data: Presensi = {
      id: presensiId,
      sesiId: latestSession.id,
      kelasId: latestSession.kelasId,
      asistenId: latestSession.asistenId,
      praktikanUid: user.uid,
      nama: user.nama,
      nim: user.nim ?? '',
      timestamp: new Date().toISOString(),
      latitude: sample.latitude,
      longitude: sample.longitude,
      accuracyMeters: sample.accuracyMeters,
      distanceMeters,
      effectiveRadiusMeters: effectiveRadius,
    };
    await runTransaction(db, async transaction => {
      const existing = await transaction.get(presensiRef);
      if (existing.exists()) throw new Error('ALREADY_CHECKED_IN');
      const liveSession = await transaction.get(doc(db, 'sesi', latestSession.id));
      const live = liveSession.data() as Sesi | undefined;
      if (!live || live.archived || effectiveSessionStatus(live) !== 'DIBUKA') {
        throw new Error('SESSION_CLOSED_DURING_ATTENDANCE');
      }
      transaction.set(presensiRef, { ...data, recordedAt: serverTimestamp() });
    });
    return { ok: true, data };
  } catch (error) {
    if ((error as Error).message === 'ALREADY_CHECKED_IN') {
      return { ok: false, code: 'ALREADY_CHECKED_IN', message: 'Anda sudah melakukan presensi pada sesi ini.' };
    }
    if ((error as Error).message === 'SESSION_CLOSED_DURING_ATTENDANCE') {
      return { ok: false, code: 'SESSION_NOT_OPEN', message: 'Sesi ditutup saat presensi sedang divalidasi.' };
    }
    if (await confirmedDuplicate(error, 'presensi', `${sesi.id}_${user.uid}`)) {
      return { ok: false, code: 'ALREADY_CHECKED_IN', message: 'Anda sudah melakukan presensi pada sesi ini.' };
    }
    throw error;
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
