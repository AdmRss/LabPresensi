import {
  collection,
  deleteField,
  doc,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  where,
} from 'firebase/firestore';
import { getFunctions, httpsCallable } from 'firebase/functions';

import type { LokasiPraktikum } from '@/features/kelola/kelolaService';
import { app, auth, db, localEmulators } from '@/lib/firebase';
import type { AppUser, Kelas, KelasAkademik, Result, Role } from '@/types';
import { mapCallableError, mapFirebaseError } from '@/utils/firebaseError';
import type { AssignData, EnrollData, Evaluated, LabData } from './importRows';
import { getLocalDashboard } from './localDashboard';

export type LabRecord = LokasiPraktikum & { praktikum?: string; gracePeriodMinutes?: number };

export type Offering = {
  praktikum: string;
  periode: string;
  aktif: boolean;
  pemetaanKelas: Partial<Record<KelasAkademik, string>>;
};

export type CommitOutcome = { success: number; failed: string[]; note?: string };

type Failure = (message: string) => void;

// ---------- Data dalam lingkup Aslab ----------

/** Mata kuliah tanggung jawab Aslab, ditetapkan lewat provisioning tepercaya. */
export function subscribeAslabScope(uid: string, onData: (courses: string[]) => void, onError: Failure) {
  return onSnapshot(doc(db, 'lingkupAslab', uid),
    snapshot => onData([...(snapshot.data()?.praktikum ?? [])].sort()),
    error => onError(mapFirebaseError(error)));
}

export function subscribeOfferings(courses: string[], onData: (rows: Offering[]) => void, onError: Failure) {
  return onSnapshot(query(collection(db, 'penyelenggaraan'), where('praktikum', 'in', courses)),
    snapshot => onData(snapshot.docs.map(row => row.data() as Offering)),
    error => onError(mapFirebaseError(error)));
}

export function subscribeManagedClasses(courses: string[], onData: (rows: Kelas[]) => void, onError: Failure) {
  return onSnapshot(query(collection(db, 'kelas'), where('praktikum', 'in', courses)),
    snapshot => onData(snapshot.docs
      .map(row => ({ ...(row.data() as Kelas), id: row.id }))
      .filter(row => !row.archived)
      .sort((a, b) => a.praktikum.localeCompare(b.praktikum, 'id') || a.nama.localeCompare(b.nama, 'id'))),
    error => onError(mapFirebaseError(error)));
}

export function subscribeUsers(role: Extract<Role, 'praktikan' | 'asprak'>, onData: (rows: AppUser[]) => void, onError: Failure) {
  return onSnapshot(query(collection(db, 'users'), where('role', '==', role)),
    snapshot => onData(snapshot.docs
      .map(row => ({ ...(row.data() as AppUser), uid: row.id }))
      // Profil tidak lengkap juga ditolak saat masuk; di sini dilewati agar satu dokumen rusak tidak menjatuhkan layar.
      .filter(row => typeof row.nama === 'string')
      .sort((a, b) => a.nama.localeCompare(b.nama, 'id'))),
    error => onError(mapFirebaseError(error)));
}

// ---------- Penyelenggaraan, kelas, lab ----------

export async function saveOffering(offering: Offering): Promise<Result> {
  const uid = auth.currentUser?.uid;
  if (!uid) return { ok: false, code: 'unauthenticated', message: 'Silakan masuk kembali.' };
  const periode = offering.periode.trim();
  if (!periode || periode.length > 40) return { ok: false, code: 'INVALID_INPUT', message: 'Periode wajib diisi, maksimal 40 karakter.' };
  try {
    await setDoc(doc(db, 'penyelenggaraan', offering.praktikum), {
      praktikum: offering.praktikum, periode, aktif: offering.aktif,
      pemetaanKelas: Object.fromEntries(Object.entries(offering.pemetaanKelas).filter(([, target]) => target)),
      updatedBy: uid, updatedAt: serverTimestamp(),
    });
    return { ok: true, data: undefined };
  } catch (error) {
    return { ok: false, code: 'OFFERING_FAILED', message: mapFirebaseError(error) };
  }
}

async function call<Request, Response>(name: string, request: Request, code: string): Promise<Result<Response>> {
  try {
    const send = httpsCallable<Request, Response>(getFunctions(app, 'us-central1'), name);
    return { ok: true, data: (await send(request)).data };
  } catch (error) {
    return { ok: false, code, message: mapCallableError(error) };
  }
}

type ClassRequest =
  | { action: 'createClass'; praktikum: string; nama: string; lokasiId: string }
  | { action: 'updateClass'; kelasId: string; nama: string; lokasiId: string }
  | { action: 'archiveClass'; kelasId: string }
  | { action: 'archiveLab'; lokasiId: string };

export function manageClass(request: ClassRequest) {
  return call<ClassRequest, { id: string; cancelledSessions?: number }>('manageClass', request, 'CLASS_FAILED');
}

export async function saveLab(id: string | undefined, data: LabData): Promise<Result> {
  try {
    const ref = id ? doc(db, 'lokasiPraktikum', id) : doc(collection(db, 'lokasiPraktikum'));
    // Isian yang dikosongkan dihapus; bidang lain pada dokumen (misalnya kode gedung) tetap dipertahankan.
    const cleared = id
      ? Object.fromEntries((['latitude', 'longitude', 'radiusMeters', 'gracePeriodMinutes'] as const)
        .filter(key => data[key] === undefined).map(key => [key, deleteField()]))
      : {};
    await setDoc(ref, { ...data, ...cleared, archived: false }, { merge: Boolean(id) });
    return { ok: true, data: undefined };
  } catch (error) {
    return { ok: false, code: 'LAB_FAILED', message: mapFirebaseError(error) };
  }
}

// ---------- Distribusi ----------

export type DistributionOutcome = { handedOver: number; waiting: number };

type DistributionRequest = {
  action: 'assignPraktikan' | 'movePraktikan' | 'removePraktikan' | 'assignAsprak' | 'moveAsprak';
  memberUid: string;
  toKelasId: string;
  fromKelasId?: string;
  lokasiId?: string;
};

// Peserta dan Asprak hanya diubah backend agar rekap lama dibekukan dan sesi mendatang diserahterimakan.
const distribute = (code: string, request: DistributionRequest) =>
  call<DistributionRequest, DistributionOutcome>('manageDistribution', request, code);

export function assignPraktikanToKelas(kelasId: string, praktikanUid: string) {
  return distribute('ASSIGN_PRAKTIKAN_FAILED', { action: 'assignPraktikan', memberUid: praktikanUid, toKelasId: kelasId });
}

/** Mengeluarkan praktikan dari kelas tanpa menghapus akun atau riwayatnya. */
export function removePraktikanKelas(kelasId: string, praktikanUid: string) {
  return distribute('REMOVE_PRAKTIKAN_FAILED', { action: 'removePraktikan', memberUid: praktikanUid, toKelasId: kelasId });
}

export function assignAsprakToKelas(kelasId: string, asprakUid: string, lokasiId?: string) {
  return distribute('ASSIGN_ASPRAK_FAILED',
    { action: 'assignAsprak', memberUid: asprakUid, toKelasId: kelasId, ...(lokasiId ? { lokasiId } : {}) });
}

export function transferPraktikanKelas(params: { fromKelasId: string; toKelasId: string; praktikanUid: string }) {
  return distribute('TRANSFER_PRAKTIKAN_FAILED', { action: 'movePraktikan',
    memberUid: params.praktikanUid, fromKelasId: params.fromKelasId, toKelasId: params.toKelasId });
}

export function transferAsprakKelas(params: { fromKelasId: string; toKelasId: string; asprakUid: string }) {
  return distribute('TRANSFER_ASPRAK_FAILED', { action: 'moveAsprak',
    memberUid: params.asprakUid, fromKelasId: params.fromKelasId, toKelasId: params.toKelasId });
}

export function describeOutcome({ handedOver, waiting }: DistributionOutcome) {
  return [
    handedOver ? `${handedOver} sesi mendatang diserahterimakan.` : '',
    waiting ? `${waiting} sesi mendatang pada kelas asal menunggu Asprak pengganti.` : '',
  ].filter(Boolean).join(' ');
}

// ---------- Enrollment ----------

export type EnrollEntry = { praktikanUid: string; kelasId: string };
export type EnrollResult = EnrollEntry & { status: 'added' | 'already' | 'conflict' | 'invalid' | 'blocked'; message: string };

const CHUNK = 200;

export async function enrollStudents(entries: EnrollEntry[]): Promise<Result<EnrollResult[]>> {
  const results: EnrollResult[] = [];
  for (let index = 0; index < entries.length; index += CHUNK) {
    const response = await call<{ entries: EnrollEntry[] }, { results: EnrollResult[] }>(
      'enrollPraktikan', { entries: entries.slice(index, index + CHUNK) }, 'ENROLL_FAILED');
    if (!response.ok) {
      return results.length ? { ok: false, code: response.code,
        message: `${results.length} baris sudah diproses, sisanya gagal: ${response.message}` } : response;
    }
    results.push(...response.data.results);
  }
  return { ok: true, data: results };
}

export type AcademicEntry = { praktikanUid: string; kelasAkademik: string };
export type AcademicResult = { praktikanUid: string; status: 'updated' | 'same' | 'differs' | 'invalid'; current: string | null };

export async function setAcademicClasses(entries: AcademicEntry[], overwrite: boolean): Promise<Result<AcademicResult[]>> {
  const results: AcademicResult[] = [];
  for (let index = 0; index < entries.length; index += CHUNK) {
    const response = await call<{ entries: AcademicEntry[]; overwrite: boolean }, { results: AcademicResult[] }>(
      'setAcademicClass', { entries: entries.slice(index, index + CHUNK), overwrite }, 'ACADEMIC_FAILED');
    if (!response.ok) return response;
    results.push(...response.data.results);
  }
  return { ok: true, data: results };
}

/** Menyimpan baris praktikan yang siap; kelas akademik hanya diubah bila diminta secara eksplisit. */
export async function commitEnrollment(rows: Evaluated<EnrollData>[], updateAcademic: boolean): Promise<CommitOutcome> {
  const ready = rows.filter(row => row.status === 'siap' && row.data);
  const failed: string[] = [];
  let success = 0;
  const placed = new Set(rows.filter(row => row.status === 'sudah' && row.data).map(row => row.data!.uid));
  if (ready.length) {
    const response = await enrollStudents(ready.map(row => ({ praktikanUid: row.data!.uid, kelasId: row.data!.kelasId })));
    if (!response.ok) return { success: 0, failed: [response.message] };
    for (const result of response.data) {
      const row = ready.find(item => item.data!.uid === result.praktikanUid && item.data!.kelasId === result.kelasId);
      if (result.status === 'added') success += 1;
      else if (result.status !== 'already') failed.push(`Baris ${row?.draft.line ?? '?'}: ${result.message}`);
      if (result.status === 'added' || result.status === 'already') placed.add(result.praktikanUid);
    }
  }
  let note: string | undefined;
  if (updateAcademic) {
    const changes = rows.filter(row => row.data && placed.has(row.data.uid) && row.data.academic.from !== row.data.academic.to);
    if (changes.length) {
      const response = await setAcademicClasses(
        changes.map(row => ({ praktikanUid: row.data!.uid, kelasAkademik: row.data!.academic.to })), true);
      if (response.ok) note = `Kelas akademik diperbarui untuk ${response.data.filter(row => row.status === 'updated').length} mahasiswa.`;
      else failed.push('Kelas akademik belum diperbarui: ' + response.message);
    }
  }
  return { success, failed, note };
}

export async function commitAssignments(rows: Evaluated<AssignData>[]): Promise<CommitOutcome> {
  const failed: string[] = [];
  let success = 0;
  let handedOver = 0;
  let waiting = 0;
  for (const row of rows) {
    if (row.status !== 'siap' || !row.data) continue;
    const response = await assignAsprakToKelas(row.data.kelasId, row.data.uid, row.data.lokasiId);
    if (response.ok) {
      success += 1;
      handedOver += response.data.handedOver;
      waiting += response.data.waiting;
    } else failed.push(`Baris ${row.draft.line}: ${response.message}`);
  }
  return { success, failed, note: describeOutcome({ handedOver, waiting }) || undefined };
}

export async function commitLabs(rows: Evaluated<LabData>[]): Promise<CommitOutcome> {
  const failed: string[] = [];
  let success = 0;
  for (const row of rows) {
    if (row.status !== 'siap' || !row.data) continue;
    const response = await saveLab(undefined, row.data);
    if (response.ok) success += 1;
    else failed.push(`Baris ${row.draft.line}: ${response.message}`);
  }
  return { success, failed };
}

// ---------- Dashboard ----------

export type DashboardRange = 'day' | 'week' | 'month';
export type Money = { count: number; amount: number };
export type DashboardSession = {
  sesiId: string; praktikum: string; kelasNama: string; lab: string; tanggal: string; jamMulai: string; jamSelesai: string;
};
export type SessionState = 'berlangsung' | 'akan-datang' | 'selesai' | 'tidak-dibuka' | 'dibatalkan';
/** null berarti tidak dapat dibaca tanpa Cloud Functions, bukan nol. */
export type OpenSessionProgress = DashboardSession & {
  peserta: number; hadir: number | null; terlambat: number | null; izin: number | null;
};
export type LabStatus = {
  id: string; nama: string; praktikum: string; latitude: number | null; longitude: number | null;
  radiusMeters: number | null; gracePeriodMinutes: number | null;
  berlangsung: DashboardSession[]; berikutnya: DashboardSession | null;
};
export type FinanceEntry = {
  id: string; jenis: 'terbit' | 'diterima'; waktu: number; nominal: number;
  status: 'menunggu' | 'lunas' | 'gagal' | 'dibebaskan' | 'tinjau'; simulasi: boolean;
  nama: string; praktikum: string; kelasNama: string;
};
export type AslabDashboard = {
  range: DashboardRange; from: string; to: string; generatedAt: number; courses: string[];
  activity: {
    lab: number; kelas: number; kelasTanpaAsprak: number; asprak: number; praktikan: number;
    sesiDijadwalkan: number; sesiSelesai: number; sesiDibuka: OpenSessionProgress[]; izinMenunggu: number | null;
  };
  finance: {
    issued: Money; issuedWaived: Money; received: Money; simulated: Money; outstanding: Money;
    reviewRequired: number; duplicatePayments: number; history: FinanceEntry[]; historyTotal: number;
  } | null;
  labs: LabStatus[];
  schedule: (DashboardSession & { state: SessionState })[]; scheduleTotal: number;
  history: (OpenSessionProgress & { state: SessionState })[]; historyTotal: number;
};

export async function getDashboard(range: DashboardRange, date: string): Promise<Result<AslabDashboard>> {
  try {
    const send = httpsCallable<{ range: DashboardRange; date: string }, AslabDashboard>(
      getFunctions(app, 'us-central1'), 'getAslabDashboard');
    return { ok: true, data: (await send({ range, date })).data };
  } catch (error) {
    // Pada project tanpa Cloud Functions, panggilan gagal dengan salah satu kode ini.
    const code = (error as { code?: string }).code ?? '';
    if (localEmulators || !['functions/not-found', 'functions/internal', 'functions/unavailable'].includes(code)) {
      return { ok: false, code: 'DASHBOARD_FAILED', message: mapCallableError(error) };
    }
  }
  try {
    return { ok: true, data: await getLocalDashboard(range, date) };
  } catch (error) {
    return { ok: false, code: 'DASHBOARD_FAILED', message: mapFirebaseError(error) };
  }
}
