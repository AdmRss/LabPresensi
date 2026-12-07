import { collection, doc, getDoc, getDocs, query, where, type DocumentData } from 'firebase/firestore';

import { auth, db } from '@/lib/firebase';
import type { AslabDashboard, DashboardRange, SessionState } from './aslabService';

// Cadangan untuk project tanpa Cloud Functions. Perhitungannya mengikuti
// functions/src/dashboard/aslabDashboard.ts, sebatas data yang diizinkan Rules untuk Aslab.
// Presensi, izin, tagihan, dan transaksi tidak terbaca, sehingga bernilai null.

type Row = { id: string; data: DocumentData };

const DAY = 86_400_000;
const WIB = 7 * 3_600_000;
const SCHEDULE_LIMIT = 50;
const HISTORY_LIMIT = 30;

const dateKey = (utc: number) => new Date(utc).toISOString().slice(0, 10);

/** Batas periode menurut WIB. Minggu dimulai hari Senin. */
function periodWib(range: DashboardRange, date: string) {
  const anchor = Date.parse(date + 'T00:00:00Z');
  let first = anchor;
  let next = anchor + DAY;
  if (range === 'week') {
    first = anchor - ((new Date(anchor).getUTCDay() + 6) % 7) * DAY;
    next = first + 7 * DAY;
  } else if (range === 'month') {
    const day = new Date(anchor);
    first = Date.UTC(day.getUTCFullYear(), day.getUTCMonth(), 1);
    next = Date.UTC(day.getUTCFullYear(), day.getUTCMonth() + 1, 1);
  }
  return { start: first - WIB, end: next - WIB, from: dateKey(first), to: dateKey(next - DAY) };
}

function instant(session: DocumentData, stampField: 'startAt' | 'endAt', clockField: 'jamMulai' | 'jamSelesai') {
  const stamp = session[stampField];
  if (typeof stamp?.toMillis === 'function') return stamp.toMillis() as number;
  const value = Date.parse(`${session.tanggal}T${session[clockField]}:00+07:00`);
  return Number.isFinite(value) ? value : null;
}

const startOf = (session: DocumentData) => instant(session, 'startAt', 'jamMulai') ?? 0;

function finished(session: DocumentData, now: number) {
  if (session.status === 'DITUTUP' || session.status === 'DIBATALKAN') return true;
  const end = instant(session, 'endAt', 'jamSelesai');
  return session.status === 'BELUM_DIBUKA' && end !== null && end <= now;
}

function stateOf(session: DocumentData, now: number): SessionState {
  if (session.status === 'DIBUKA') return 'berlangsung';
  if (session.status === 'DITUTUP') return 'selesai';
  if (session.status === 'DIBATALKAN') return 'dibatalkan';
  return finished(session, now) ? 'tidak-dibuka' : 'akan-datang';
}

const sessionRef = ({ id, data }: Row) => ({
  sesiId: id, praktikum: data.praktikum, kelasNama: data.kelasNama, lab: data.lab,
  tanggal: data.tanggal, jamMulai: data.jamMulai, jamSelesai: data.jamSelesai,
});

async function byCourse(name: string, courses: string[]): Promise<Row[]> {
  const rows: Row[] = [];
  // Query "in" Firestore menerima paling banyak 30 nilai.
  for (let index = 0; index < courses.length; index += 30) {
    const snapshot = await getDocs(query(collection(db, name), where('praktikum', 'in', courses.slice(index, index + 30))));
    rows.push(...snapshot.docs.map(row => ({ id: row.id, data: row.data() })));
  }
  return rows;
}

async function progress(classes: Row[], session: Row) {
  let members: string[] | undefined;
  try {
    members = (await getDoc(doc(db, 'pesertaSesi', session.id))).data()?.pesertaUids;
  } catch (error) {
    // Rules menolak Aslab membaca salinan yang belum ada; pakai daftar peserta kelas.
    if ((error as { code?: string }).code !== 'permission-denied') throw error;
  }
  members ??= classes.find(row => row.id === session.data.kelasId)?.data.pesertaUids ?? [];
  return { ...sessionRef(session), peserta: members!.length, hadir: null, terlambat: null, izin: null };
}

export async function getLocalDashboard(range: DashboardRange, date: string): Promise<AslabDashboard> {
  const uid = auth.currentUser?.uid;
  if (!uid) throw Object.assign(new Error('unauthenticated'), { code: 'unauthenticated' });
  const courses: string[] = (await getDoc(doc(db, 'lingkupAslab', uid))).data()?.praktikum ?? [];
  const now = Date.now();
  const period = periodWib(range, date);

  const [classes, allSessions, allLabs] = await Promise.all(
    ['kelas', 'sesi', 'lokasiPraktikum'].map(name => byCourse(name, courses)));
  const activeClasses = classes.filter(row => !row.data.archived);
  const sessions = allSessions.filter(row => !row.data.archived);
  const planned = sessions.filter(row => {
    const start = instant(row.data, 'startAt', 'jamMulai');
    return start !== null && start >= period.start && start < period.end;
  }).sort((a, b) => startOf(a.data) - startOf(b.data));
  const held = planned.filter(row => row.data.status !== 'DIBATALKAN');
  const upcoming = planned.filter(row => ['berlangsung', 'akan-datang'].includes(stateOf(row.data, now)));
  const past = planned.filter(row => !upcoming.includes(row)).reverse();

  const labs = allLabs
    .filter(row => !row.data.archived && typeof row.data.nama === 'string')
    .sort((a, b) => a.data.nama.localeCompare(b.data.nama, 'id'))
    .map(({ id, data }) => {
      const here = sessions.filter(row => row.data.lokasiId === id).sort((a, b) => startOf(a.data) - startOf(b.data));
      const next = here.find(row => stateOf(row.data, now) === 'akan-datang');
      return { id, nama: data.nama as string, praktikum: data.praktikum as string,
        latitude: data.latitude ?? null, longitude: data.longitude ?? null,
        radiusMeters: data.radiusMeters ?? null, gracePeriodMinutes: data.gracePeriodMinutes ?? null,
        berlangsung: here.filter(row => row.data.status === 'DIBUKA').map(sessionRef),
        berikutnya: next ? sessionRef(next) : null };
    });

  const [open, history] = await Promise.all([
    Promise.all(sessions.filter(row => row.data.status === 'DIBUKA').map(row => progress(classes, row))),
    Promise.all(past.slice(0, HISTORY_LIMIT)
      .map(async row => ({ ...await progress(classes, row), state: stateOf(row.data, now) }))),
  ]);

  return {
    range, from: period.from, to: period.to, generatedAt: now, courses,
    activity: {
      lab: labs.length,
      kelas: activeClasses.length,
      kelasTanpaAsprak: activeClasses.filter(row => !row.data.asistenId).length,
      asprak: new Set(activeClasses.map(row => row.data.asistenId).filter(Boolean)).size,
      praktikan: new Set(activeClasses.flatMap(row => row.data.pesertaUids ?? [])).size,
      sesiDijadwalkan: held.length,
      sesiSelesai: held.filter(row => finished(row.data, now)).length,
      sesiDibuka: open,
      izinMenunggu: null,
    },
    finance: null,
    labs,
    schedule: upcoming.slice(0, SCHEDULE_LIMIT).map(row => ({ ...sessionRef(row), state: stateOf(row.data, now) })),
    scheduleTotal: upcoming.length,
    history, historyTotal: past.length,
  };
}
