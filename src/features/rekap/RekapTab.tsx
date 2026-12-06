import { useEffect, useState, type ReactNode } from 'react';
import { FlatList, ScrollView, StyleSheet, Text, View } from 'react-native';
import { Field, Notice, ScreenHeading, ScreenState, Stamp } from '@/components/Interface';
import { Dropdown } from '@/components/Dropdown';
import { color, radius, space, surface, type } from '@/constants/design';
import { useAuth } from '@/features/auth/AuthContext';
import { subscribeSesiList } from '@/features/kelola/sesiService';
import { mapFirebaseError } from '@/utils/firebaseError';
import type { Sesi } from '@/types';
import { attendanceTime, subscribeRecap, type RecapRow } from './rekapService';
import { statusTone, summarize } from './status';

const FILTERS = [
  { id: '', label: 'Semua status' },
  { id: 'hadir', label: 'Sudah presensi' },
  { id: 'Terlambat', label: 'Terlambat' },
  { id: 'Tidak hadir dengan izin', label: 'Izin diterima' },
  { id: 'belum', label: 'Belum / tidak hadir' },
  { id: 'menunggu', label: 'Izin menunggu keputusan' },
];

function matches(row: RecapRow, filter: string) {
  if (!filter) return true;
  if (filter === 'hadir') return ['Tepat waktu', 'Terlambat', 'Hadir'].includes(row.status);
  if (filter === 'belum') return ['Belum hadir', 'Tidak hadir', 'Belum dibuka'].includes(row.status);
  if (filter === 'menunggu') return row.izinMenunggu;
  return row.status === filter;
}

export function SessionRecap({ sesi, controls }: { sesi: Sesi; controls: ReactNode }) {
  const [rows, setRows] = useState<RecapRow[]>();
  const [error, setError] = useState('');
  const [note, setNote] = useState<string>();
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState('');
  useEffect(() => subscribeRecap(sesi, (next, nextNote) => { setError(''); setRows(next); setNote(nextNote); }, reason => setError(
    reason instanceof Error && reason.message === 'ROSTER_MISSING' ? 'Daftar peserta kelas tidak tersedia.' : mapFirebaseError(reason)
  )), [sesi]);
  const term = search.trim().toLowerCase();
  const visible = (rows ?? []).filter(row => matches(row, filter)
    && (!term || row.nama.toLowerCase().includes(term) || row.nim.includes(term)));
  const totals = summarize(rows ?? []);
  const absentLabel = totals.tidakHadir ? 'Tidak hadir' : 'Belum hadir';

  return <FlatList data={error ? [] : visible} keyExtractor={row => row.uid} contentContainerStyle={[surface.page, styles.list]}
    keyboardShouldPersistTaps="handled"
    ListHeaderComponent={<View style={styles.header}>
      {controls}
      {note && !error ? <Notice tone="warning" message={note} /> : null}
      {sesi.status === 'DIBATALKAN' ? <Notice tone="warning" message="Sesi ini dibatalkan. Tidak ada kehadiran yang dihitung." /> : null}
      {rows && !error && sesi.status !== 'DIBATALKAN' ? <View style={styles.summary}>
        <Text accessibilityRole="header" style={[type.title, styles.onBlue]}>Kehadiran sesi · {totals.peserta} peserta</Text>
        <View style={styles.counts}>
          <Count label="Tepat waktu" value={totals.tepatWaktu} />
          <Count label="Terlambat" value={totals.terlambat} />
          <Count label="Izin" value={totals.izin} />
          <Count label={absentLabel} value={totals.belumHadir + totals.tidakHadir} />
          {totals.belumDinilai ? <Count label="Hadir, belum dinilai" value={totals.belumDinilai} /> : null}
        </View>
      </View> : null}
      {rows?.length && !error ? <>
        <Field accessibilityLabel="Cari nama atau NIM peserta" placeholder="Cari nama atau NIM" value={search} onChangeText={setSearch} />
        <Dropdown label="Filter status" value={filter} onChange={setFilter} options={FILTERS} />
        <Text accessibilityRole="header" style={type.heading}>Daftar peserta ({visible.length})</Text>
      </> : null}
    </View>}
    ListEmptyComponent={error ? <ScreenState title="Rekap sesi tidak tersedia" description={error} tone="danger" />
      : !rows ? <ScreenState title="Memuat peserta dan presensi…" loading tone="info" />
        : rows.length ? <ScreenState title="Tidak ada peserta yang cocok" />
          : <ScreenState title="Belum ada peserta di kelas ini" />}
    renderItem={({ item }) => <View style={styles.row}>
      <View style={styles.person}>
        <Text style={type.title}>{item.nama}</Text>
        <Text style={type.mono}>NIM {item.nim}</Text>
        {item.izinMenunggu ? <Text style={[type.label, styles.waiting]}>Izin menunggu keputusan</Text> : null}
      </View>
      <View style={styles.rowResult}>
        <Stamp label={item.status} tone={statusTone(item.status)} />
        {item.time ? <Text style={type.mono}>{attendanceTime(item.time)}</Text> : null}
      </View>
    </View>} />;
}

function Count({ label, value }: { label: string; value: number }) {
  return <View accessible accessibilityLabel={`${label}: ${value}`} style={styles.total}>
    <Text style={[type.heading, styles.onBlue]}>{value}</Text>
    <Text style={[type.label, styles.onBlue]}>{label}</Text>
  </View>;
}

export function RekapTab() {
  const { user } = useAuth();
  const uid = user?.uid;
  const [sessions, setSessions] = useState<Sesi[]>();
  const [selected, setSelected] = useState('');
  const [error, setError] = useState('');
  const [classId, setClassId] = useState('');
  useEffect(() => uid ? subscribeSesiList(uid, rows => setSessions(rows.filter(row => !row.archived)), setError)
    : undefined, [uid]);
  const classes = [...new Map(sessions?.map(row => [row.kelasId, { id: row.kelasId, label: row.kelasNama }])).values()];
  const visible = sessions?.filter(row => !classId || row.kelasId === classId);
  const sesi = visible?.find(row => row.id === selected);
  const controls = <View style={styles.header}>
    <ScreenHeading title="Rekap kehadiran" />
    {error ? <ScreenState title="Rekap tidak tersedia" description={error} tone="danger" /> : !sessions ? <ScreenState title="Memuat sesi…" loading /> : !sessions.length ? <ScreenState title="Belum ada sesi" /> : <View style={[surface.panel, styles.filters]}>
      <Dropdown label="Filter kelas" value={classId} onChange={id => { setClassId(id); setSelected(''); }}
        options={[{ id: '', label: 'Semua kelas' }, ...classes]} />
      <Dropdown label="Sesi praktikum" value={selected} onChange={setSelected}
        options={(visible ?? []).map(row => ({ id: row.id, label: `${row.praktikum} · ${row.kelasNama}\n${row.tanggal} · ${row.jamMulai} · ${row.lab}` }))} />
    </View>}
  </View>;
  return sesi && !error ? <SessionRecap key={sesi.id} sesi={sesi} controls={controls} /> :
    <ScrollView contentContainerStyle={surface.page}>
      {controls}
      {Boolean(visible?.length) && !error ? <ScreenState title="Pilih sesi untuk melihat rekap" /> : null}
    </ScrollView>;
}

const styles = StyleSheet.create({
  header: { gap: space.inset },
  list: { gap: space.sm },
  filters: { padding: space.md, gap: space.md },
  summary: {
    backgroundColor: color.blueInk, borderRadius: radius, borderLeftWidth: 4, borderLeftColor: color.cobalt,
    padding: space.inset, gap: space.md,
  },
  counts: { flexDirection: 'row', flexWrap: 'wrap', gap: space.md },
  total: { flexGrow: 1, flexBasis: 80, gap: space.xs },
  onBlue: { color: color.onAccent },
  waiting: { color: color.amber },
  row: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: space.sm, borderBottomWidth: 1, borderBottomColor: color.line, paddingBottom: space.md },
  person: { flexGrow: 1, flexShrink: 1, flexBasis: 150, gap: space.xs },
  rowResult: { gap: space.xs },
});
