import { useEffect, useState } from 'react';
import { FlatList, StyleSheet, Text, View } from 'react-native';
import { Action, Field, Notice, ScreenHeading, ScreenState, Segments, Stamp } from '@/components/Interface';
import { Sheet } from '@/components/Sheet';
import { color, space, surface, type } from '@/constants/design';
import type { AppUser, Kelas } from '@/types';
import { getPraktikanList, subscribeKelas, subscribeLocations, type LokasiPraktikum } from './kelolaService';
import { SesiTab } from './SesiTab';

const TABS = [{ key: 'KELAS', label: 'Kelas & peserta' }, { key: 'SESI', label: 'Sesi praktikum' }] as const;

export function KelolaTab({ asistenId, notificationSessionId }: { asistenId?: string; notificationSessionId?: string }) {
  const [tab, setTab] = useState<'KELAS' | 'SESI'>(notificationSessionId ? 'SESI' : 'KELAS');
  const [classes, setClasses] = useState<Kelas[]>();
  const [locations, setLocations] = useState<LokasiPraktikum[]>([]);
  const [error, setError] = useState('');
  const [rosterClass, setRosterClass] = useState<Kelas>();
  const [participants, setParticipants] = useState<AppUser[]>();
  const [search, setSearch] = useState('');
  const [rosterError, setRosterError] = useState('');
  const liveClass = classes?.find(row => row.id === rosterClass?.id);
  useEffect(() => asistenId ? subscribeKelas(asistenId, setClasses, setError) : undefined, [asistenId]);
  useEffect(() => subscribeLocations(setLocations, setError), []);

  const rosterKey = liveClass?.pesertaUids.join();
  useEffect(() => {
    if (!liveClass) return;
    let current = true;
    void getPraktikanList(liveClass).then(result => {
      if (!current) return;
      setParticipants(result.ok ? result.data : []);
      setRosterError(result.ok ? '' : result.message);
    });
    return () => { current = false; };
    // Daftar dimuat ulang hanya bila anggota kelas yang dibuka berubah.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [liveClass?.id, rosterKey]);

  const openRoster = (row: Kelas) => {
    setParticipants(undefined);
    setRosterError('');
    setSearch('');
    setRosterClass(row);
  };
  const close = () => setRosterClass(undefined);
  const labName = (id?: string) => locations.find(row => row.id === id)?.nama ?? 'Lab belum ditetapkan';
  const term = search.trim().toLowerCase();
  const shown = (participants ?? []).filter(row => !term
    || row.nama.toLowerCase().includes(term) || (row.nim ?? '').includes(term));

  return <View style={styles.container}>
    <View style={styles.tabs}><Segments items={TABS} selected={tab} onChange={setTab} label="Bagian kelola" /></View>
    {tab === 'SESI' ? <SesiTab asistenId={asistenId} kelasList={classes ?? []} notificationSessionId={notificationSessionId} /> : (
      <FlatList data={classes ?? []} keyExtractor={row => row.id} contentContainerStyle={surface.page}
        ListHeaderComponent={<ScreenHeading title="Kelas yang ditugaskan">
          <Text style={type.muted}>Kelas, peserta, dan penugasan diatur oleh Asisten Lab.</Text>
          {error ? <Notice message={error} /> : null}
        </ScreenHeading>}
        ListEmptyComponent={error ? undefined : classes
          ? <ScreenState title="Belum ada kelas yang ditugaskan" description="Minta Asisten Lab menugaskan kelas dan laboratorium Anda." />
          : <ScreenState title="Memuat kelas…" loading />}
        renderItem={({ item }) => <View style={[surface.panel, styles.card]}>
          <View style={styles.classIdentity}>
            <Text style={type.title}>{item.praktikum}</Text>
            <Text style={type.body}>{item.nama}</Text>
            <Text style={type.muted}>{labName(item.lokasiId)}</Text>
          </View>
          <View style={styles.classActions}>
            <Stamp label={String(item.pesertaUids.length) + ' peserta'} />
            <Action label="Lihat peserta" accessibilityLabel={`Lihat peserta ${item.nama} · ${item.praktikum}`} variant="quiet" onPress={() => openRoster(item)} />
          </View>
        </View>} />
    )}
    {rosterClass ? <Sheet list visible title={'Peserta ' + rosterClass.nama} onClose={close}
      footer={<Action label="Selesai" variant="secondary" onPress={close} />}>
      {rosterError ? <Notice message={rosterError} /> : null}
      {!liveClass ? <Notice message="Kelas sudah tidak tersedia." />
        : !participants ? <ScreenState title="Memuat peserta…" loading />
          : <FlatList data={shown} keyExtractor={row => row.uid} keyboardShouldPersistTaps="handled"
            ListHeaderComponent={<View style={styles.search}>
              <Text style={type.muted}>{rosterClass.praktikum} · {liveClass.pesertaUids.length} peserta terdaftar</Text>
              <Field accessibilityLabel="Cari peserta" placeholder="Cari nama atau NIM" value={search} onChangeText={setSearch} />
            </View>}
            ListEmptyComponent={<ScreenState title={participants.length ? 'Tidak ada peserta yang cocok' : 'Belum ada peserta'} />}
            renderItem={({ item }) => <View style={styles.participant}>
              <Text style={type.body}>{item.nama}</Text>
              <Text style={type.mono}>NIM {item.nim ?? '—'}{item.kelasAkademik ? ' · Kelas akademik ' + item.kelasAkademik : ''}</Text>
            </View>} />}
    </Sheet> : null}
  </View>;
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  tabs: { paddingHorizontal: space.gutter, paddingTop: space.md },
  card: { overflow: 'hidden' },
  classIdentity: { padding: space.inset, gap: space.xs },
  classActions: {
    borderTopWidth: 1, borderTopColor: color.line, paddingHorizontal: space.inset, paddingVertical: space.xs,
    flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', justifyContent: 'space-between', gap: space.xs,
  },
  search: { gap: space.sm, paddingBottom: space.sm },
  participant: { paddingVertical: space.sm, borderBottomWidth: 1, borderBottomColor: color.line, gap: space.xs },
});
