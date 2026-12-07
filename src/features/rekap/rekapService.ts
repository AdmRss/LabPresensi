import { collection, doc, getDoc, onSnapshot, query, where } from 'firebase/firestore';
import { db } from '@/lib/firebase';
import type { AppUser, Izin, Presensi, Sesi, SessionStatus } from '@/types';
import { readPresensi } from '@/features/jadwal/services/jadwalService';
import { attendanceStatus, EXCUSED, type AttendanceStatus } from './status';

export { EXCUSED };

type Identity = Pick<AppUser, 'nama' | 'nim'>;
export function attendanceTime(value: string): string {
  const date = new Date(value);
  return Number.isFinite(date.getTime()) ? date.toLocaleTimeString('id-ID') : 'Waktu tidak tersedia';
}

export function recapRows(uids: string[], profiles: Map<string, Identity | null>, attendance: Presensi[], leave: Izin[],
  sessionStatus: SessionStatus) {
  const present = new Map(attendance.map(row => [row.praktikanUid, row]));
  const excused = new Map(leave.filter(row => row.status === 'DITERIMA').map(row => [row.praktikanUid, row]));
  const waiting = new Set(leave.filter(row => row.status === 'MENUNGGU').map(row => row.praktikanUid));
  return [...new Set(uids)].map(uid => {
    const record = present.get(uid);
    const identity = profiles.get(uid) ?? record ?? excused.get(uid);
    const status = attendanceStatus({ excused: excused.has(uid), record, sessionStatus });
    return { uid, nama: identity?.nama ?? uid, nim: identity?.nim ?? '–', status,
      time: excused.has(uid) ? undefined : record?.timestamp, izinMenunggu: waiting.has(uid) };
  }).sort((a, b) => a.nama.localeCompare(b.nama, 'id'));
}

export type RecapRow = ReturnType<typeof recapRows>[number];

// Dokumen dibaca satu per satu karena Rules memberi izin per dokumen, bukan untuk daftar.
async function loadMissing<T>(kind: string, ids: string[], cache: Map<string, T | null>) {
  const missing = [...new Set(ids)].filter(id => !cache.has(id));
  for (let i = 0; i < missing.length; i += 20) {
    await Promise.all(missing.slice(i, i + 20).map(async id => {
      try {
        const row = await getDoc(doc(db, kind, id));
        cache.set(id, row.exists() ? row.data() as T : null);
      } catch (error) {
        if ((error as { code?: string }).code !== 'permission-denied') throw error;
        cache.set(id, null);
      }
    }));
  }
}

export const NO_SNAPSHOT_NOTE =
  'Sesi lama ini tidak memiliki salinan daftar peserta. Hanya catatan presensi dan izin yang ditampilkan.';

export function subscribeRecap(sesi: Sesi, onRows: (rows: RecapRow[], note?: string) => void,
  onError: (error: unknown) => void) {
  let live = true;
  let generation = 0;
  let roster: string[] | undefined;
  let note: string | undefined;
  let attendance: Presensi[] | undefined;
  let leave: Izin[] | undefined;
  let status: SessionStatus = sesi.status;
  let stopClass: (() => void) | undefined;
  const profiles = new Map<string, Identity | null>();
  function publish() {
    if (!live || !roster || !attendance || !leave) return;
    // Orang yang tercatat hadir atau diizinkan tidak boleh hilang dari rekap.
    const recorded = [...attendance, ...leave.filter(row => row.status === 'DITERIMA')].map(row => row.praktikanUid);
    onRows(recapRows([...roster, ...recorded], profiles, attendance, leave, status), note);
  }
  async function applyRoster(ids: string[], nextNote?: string) {
    const version = ++generation;
    roster = undefined;
    try {
      await loadMissing('users', ids, profiles);
      if (live && version === generation) { roster = ids; note = nextNote; publish(); }
    } catch (error) { if (live && version === generation) onError(error); }
  }
  // Tanpa salinan: sesi yang belum dibuka (atau data lama) mengikuti daftar kelas selama petugasnya sama.
  function followClass() {
    const unknown = () => sesi.status === 'BELUM_DIBUKA'
      ? onError(new Error('ROSTER_MISSING')) : void applyRoster([], NO_SNAPSHOT_NOTE);
    stopClass ??= onSnapshot(doc(db, 'kelas', sesi.kelasId), snapshot => {
      const data = snapshot.data();
      if (!Array.isArray(data?.pesertaUids) || data.asistenId !== sesi.asistenId) unknown();
      else void applyRoster(data.pesertaUids);
    }, error => (error as { code?: string }).code === 'permission-denied' ? unknown() : onError(error));
  }
  const records = (kind: string) => query(collection(db, kind), where('asistenId', '==', sesi.asistenId),
    where('sesiId', '==', sesi.id));
  const stops = [
    onSnapshot(doc(db, 'sesi', sesi.id), snapshot => {
      const next = snapshot.data()?.status as SessionStatus | undefined;
      if (next && next !== status) { status = next; publish(); }
    }, onError),
    onSnapshot(doc(db, 'pesertaSesi', sesi.id), snapshot => {
      const ids = snapshot.data()?.pesertaUids;
      if (!Array.isArray(ids)) { followClass(); return; }
      stopClass?.();
      stopClass = () => {};
      void applyRoster(ids);
    }, onError),
    onSnapshot(records('presensi'), { includeMetadataChanges: true }, snap => {
      if (!snap.metadata.hasPendingWrites) {
        attendance = snap.docs.map(row => readPresensi(row.data()));
        void loadMissing('users', attendance.map(row => row.praktikanUid), profiles).then(publish, onError);
      }
    }, onError),
    onSnapshot(records('izin'), { includeMetadataChanges: true }, snap => {
      if (!snap.metadata.hasPendingWrites) { leave = snap.docs.map(row => row.data() as Izin); publish(); }
    }, onError),
  ];
  return () => { live = false; stops.forEach(stop => stop()); stopClass?.(); };
}

export type HistoryRow = { id: string; label: string; date: string; time?: string; status: AttendanceStatus };

/**
 * Riwayat praktikan: catatan presensi, izin yang diterima, dan sesi tertutup yang diikutinya tanpa
 * catatan (tidak hadir). Tidak ada dokumen presensi yang dibuat untuk ketidakhadiran.
 */
export function subscribeHistory(uid: string, onRows: (rows: HistoryRow[]) => void, onError: (error: unknown) => void) {
  let generation = 0;
  let records: Presensi[] | undefined;
  let excused: Izin[] | undefined;
  let joined: string[] | undefined;
  const sessions = new Map<string, Sesi | null>();
  async function publish() {
    const version = ++generation;
    if (!records || !excused || !joined) return;
    const bySession = new Map<string, { id: string; time?: string; record?: Presensi; excused: boolean; sortAt: string }>();
    for (const row of records) bySession.set(row.sesiId, { id: row.id, time: row.timestamp, record: row, excused: false, sortAt: row.timestamp });
    for (const row of excused) bySession.set(row.sesiId, { id: row.id, excused: true, sortAt: row.waktuKeputusan ?? row.createdAt });
    const absent = joined.filter(id => !bySession.has(id));
    try {
      // Status sesi tanpa catatan dapat berubah dari dibuka ke ditutup, jadi dibaca ulang.
      const final = (status?: SessionStatus) => status === 'DITUTUP' || status === 'DIBATALKAN';
      for (const id of absent) if (!final(sessions.get(id)?.status)) sessions.delete(id);
      await loadMissing('sesi', [...bySession.keys(), ...absent], sessions);
      if (version !== generation) return;
      for (const id of absent) {
        const session = sessions.get(id);
        if (session && final(session.status) && !session.archived) {
          bySession.set(id, { id: id + '_' + uid, excused: false, sortAt: session.closedAt ?? session.tanggal });
        }
      }
      onRows([...bySession].map(([sesiId, row]) => {
        const session = sessions.get(sesiId);
        return {
          id: row.id, time: row.time,
          status: attendanceStatus({ excused: row.excused, record: row.record,
            sessionStatus: session?.status === 'DIBATALKAN' ? 'DIBATALKAN' : 'DITUTUP' }),
          label: session?.praktikum ?? row.record?.praktikum ?? 'Sesi ' + sesiId,
          date: session?.tanggal ?? row.record?.tanggal ?? 'Tanggal sesi tidak tersedia',
          sortAt: row.sortAt,
        };
      }).sort((a, b) => b.sortAt.localeCompare(a.sortAt)).map(({ sortAt, ...row }) => row));
    } catch (error) { if (version === generation) onError(error); }
  }
  const own = (kind: string) => query(collection(db, kind), where('praktikanUid', '==', uid));
  const options = { includeMetadataChanges: true };
  const attendance = onSnapshot(own('presensi'), options, snap => {
    if (snap.metadata.hasPendingWrites) return;
    records = snap.docs.map(row => readPresensi(row.data()));
    void publish();
  }, onError);
  const leave = onSnapshot(own('izin'), options, snap => {
    if (snap.metadata.hasPendingWrites) return;
    excused = snap.docs.map(row => row.data() as Izin).filter(row => row.status === 'DITERIMA');
    void publish();
  }, onError);
  const snapshots = onSnapshot(query(collection(db, 'pesertaSesi'), where('pesertaUids', 'array-contains', uid)), snap => {
    joined = snap.docs.map(row => row.id);
    void publish();
  }, onError);
  return () => { generation++; attendance(); leave(); snapshots(); };
}
