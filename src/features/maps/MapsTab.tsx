import { Camera, Map, Marker, type CameraRef } from '@maplibre/maplibre-react-native';
import { useEffect, useMemo, useRef, useState } from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';

import { Action, Notice, ScreenHeading, Stamp } from '@/components/Interface';
import { color, space, surface, type } from '@/constants/design';
import { subscribeLocations, type LokasiPraktikum } from '@/features/kelola/kelolaService';
import { useScheduleClock } from '@/features/kelola/useScheduleClock';
import { subscribeLabActivity } from './activityService';
import { groupMarkers, initialView, labSchedule, type Activity } from './labActivity';
import { useUserPosition } from './useUserPosition';

const BUILDING_E: [number, number] = [110.440765625, -7.0482375];
const dateLabel = new Intl.DateTimeFormat('id-ID', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' });

function ActivityCard({ activity, heading }: { activity: Activity; heading: string }) {
  return (
    <View style={styles.activity}>
      <Stamp label={heading} tone={activity.status === 'DIBUKA' ? 'success' : 'info'} />
      <Text style={type.title}>{activity.praktikum} · {activity.kelasNama}</Text>
      <Text style={type.muted}>
        {dateLabel.format(new Date(activity.tanggal + 'T00:00:00Z'))}, {activity.jamMulai}–{activity.jamSelesai} WIB
      </Text>
    </View>
  );
}

export function MapsTab({ initialLocationId }: { initialLocationId?: string } = {}) {
  const [labs, setLabs] = useState<LokasiPraktikum[]>();
  const [activities, setActivities] = useState<Activity[]>();
  const [error, setError] = useState('');
  const [selectedId, setSelectedId] = useState(initialLocationId ?? '');
  const [groupKey, setGroupKey] = useState('');
  const [attempt, setAttempt] = useState(0);
  const camera = useRef<CameraRef>(null);
  const now = useScheduleClock();
  const { position, status, enable } = useUserPosition();

  useEffect(() => {
    const stops = [subscribeLocations(setLabs, setError), subscribeLabActivity(setActivities, setError)];
    return () => stops.forEach(stop => stop());
  }, [attempt]);

  const groups = useMemo(() => groupMarkers(labs ?? []), [labs]);
  const selected = labs?.find(lab => lab.id === selectedId);
  const group = groups.find(item => item.key === groupKey);
  const withoutPoint = (labs ?? []).filter(lab => lab.latitude === undefined || lab.longitude === undefined);
  const schedule = selected ? labSchedule(activities ?? [], selected.id, now) : undefined;

  const focus = selected && selected.latitude !== undefined && selected.longitude !== undefined
    ? `${selected.longitude},${selected.latitude}` : '';
  useEffect(() => {
    if (!focus) return;
    const [longitude, latitude] = focus.split(',').map(Number);
    camera.current?.easeTo({ center: [longitude, latitude], zoom: 17, duration: 600 });
  }, [focus]);

  const points: [number, number][] = selected?.latitude !== undefined && selected.longitude !== undefined
    ? [[selected.longitude, selected.latitude]] : groups.map(item => item.lngLat);

  const centerOnUser = () => {
    if (position) camera.current?.easeTo({ center: position, zoom: 17, duration: 600 });
    else void enable();
  };

  const labChips = (rows: LokasiPraktikum[]) => (
    <View style={styles.chips}>
      {rows.map(lab => <Action key={lab.id} label={lab.nama} variant={lab.id === selectedId ? 'primary' : 'secondary'}
        accessibilityState={{ selected: lab.id === selectedId }} onPress={() => setSelectedId(lab.id)} />)}
    </View>
  );

  return (
    <View style={styles.container}>
      <View style={styles.header}>
        <ScreenHeading title="Peta lab" />
      </View>
      <View style={styles.mapArea}>
        <Map style={styles.map} mapStyle="https://tiles.openfreemap.org/styles/liberty"
          attributionPosition={{ bottom: 8, right: 8 }}>
          {/* Pandangan awal hanya diterapkan saat kamera dipasang, jadi dipasang ulang sekali setelah koordinat tiba. */}
          <Camera key={groups.length ? 'lab' : 'awal'} ref={camera} initialViewState={initialView(points, BUILDING_E)} />
          {groups.map(item => (
            <Marker key={item.key} id={'lab-' + item.key} lngLat={item.lngLat}
              onPress={() => {
                setGroupKey(item.key);
                setSelectedId(item.labs.length === 1 ? item.labs[0].id : '');
              }}>
              <View accessibilityLabel={item.labs.map(lab => lab.nama).join(', ')}
                style={[styles.pin, item.labs.some(lab => lab.id === selectedId) && styles.pinActive]}>
                <Text style={styles.pinText}>{item.labs.length > 1 ? item.labs.length : item.labs[0].nama.slice(0, 1)}</Text>
              </View>
            </Marker>
          ))}
          {position ? (
            <Marker id="user-location" lngLat={position}>
              <View accessibilityLabel="Posisi Anda" style={styles.user} />
            </Marker>
          ) : null}
        </Map>
        <View style={styles.controls}>
          <Action label={position ? 'Ke posisi saya' : 'Aktifkan lokasi saya'} variant="secondary" onPress={centerOnUser} />
          <Text accessibilityLiveRegion="polite" style={styles.status}>{status}</Text>
        </View>
      </View>

      <ScrollView style={styles.panel} contentContainerStyle={styles.panelContent}>
        {error ? <View style={styles.block}>
          <Notice message={error} />
          <Action label="Coba lagi" variant="secondary" onPress={() => { setError(''); setAttempt(value => value + 1); }} />
        </View> : null}
        {!labs ? <Text style={type.muted}>Memuat laboratorium…</Text>
          : !labs.length ? <Text style={type.muted}>Belum ada laboratorium terdaftar.</Text> : null}
        {group && group.labs.length > 1 ? <View style={styles.block}>
          <Text style={type.label}>{group.labs.length} lab pada titik ini</Text>
          {labChips(group.labs)}
        </View> : null}

        {selected && schedule ? <View style={[surface.panel, styles.detail]}>
          <Text accessibilityRole="header" style={type.heading}>{selected.nama}</Text>
          <Text style={type.muted}>{selected.praktikum ?? 'Praktikum belum ditetapkan'}</Text>
          {selected.latitude === undefined ? <Notice tone="warning" message="Koordinat lab ini belum diisi Asisten Lab." /> : null}
          {!activities ? <Text style={type.muted}>Memuat jadwal…</Text> : <>
            {schedule.current.length
              ? schedule.current.map(row => <ActivityCard key={row.sesiId} activity={row} heading="Sedang berlangsung" />)
              : <Text style={type.body}>Tidak ada kegiatan yang sedang berlangsung.</Text>}
            {schedule.next
              ? <ActivityCard activity={schedule.next}
                heading={schedule.next.startAt <= now ? 'Terjadwal sekarang, belum dibuka' : 'Berikutnya'} />
              : <Text style={type.muted}>Belum ada kegiatan berikutnya.</Text>}
          </>}
        </View> : labs?.length ? <Text style={type.muted}>Pilih penanda atau nama lab untuk melihat kegiatannya.</Text> : null}

        {labs?.length ? <View style={styles.block}>
          <Text style={type.label}>Semua lab</Text>
          {labChips(labs)}
          {withoutPoint.length ? <Text style={type.muted}>
            Tanpa penanda karena koordinat belum diisi: {withoutPoint.map(lab => lab.nama).join(', ')}.
          </Text> : null}
        </View> : null}
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: color.paper },
  header: { paddingHorizontal: space.gutter, paddingTop: space.md },
  mapArea: { flex: 1, minHeight: 180, marginTop: space.sm },
  map: { flex: 1 },
  pin: { minWidth: 36, height: 36, borderRadius: 18, paddingHorizontal: space.sm, backgroundColor: color.cobalt, alignItems: 'center', justifyContent: 'center', borderWidth: 2, borderColor: color.paper },
  pinActive: { backgroundColor: color.blueInk, transform: [{ scale: 1.15 }] },
  pinText: { color: color.onAccent, fontWeight: '700', fontSize: 14 },
  user: { width: 20, height: 20, borderRadius: 10, backgroundColor: color.green, borderWidth: 3, borderColor: color.onAccent },
  controls: { position: 'absolute', top: space.sm, right: space.sm, alignItems: 'flex-end', gap: space.xs, maxWidth: '75%' },
  status: { ...type.muted, backgroundColor: color.sheet, paddingHorizontal: space.sm, paddingVertical: space.xs, borderRadius: 4, overflow: 'hidden' },
  panel: { flex: 1, backgroundColor: color.sheet, borderTopWidth: 1, borderTopColor: color.line },
  panelContent: { padding: space.inset, gap: space.md },
  block: { gap: space.sm },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: space.xs },
  detail: { padding: space.md, gap: space.sm },
  activity: { gap: space.xs, borderTopWidth: 1, borderTopColor: color.line, paddingTop: space.sm },
});
