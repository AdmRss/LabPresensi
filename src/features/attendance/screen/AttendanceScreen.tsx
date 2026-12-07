import { router } from 'expo-router';
import { doc, onSnapshot } from 'firebase/firestore';
import { useEffect, useRef, useState } from 'react';
import { ScrollView, Text } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Action, Notice, ScreenHeading, ScreenState } from '@/components/Interface';
import { StatusBadge } from '@/components/StatusBadge';
import { surface, type } from '@/constants/design';
import { subscribeToPresensi, subscribeToStudentSessions } from '@/features/jadwal/services/jadwalService';
import { ownSessionQuery } from '@/features/jadwal/services/submission';
import { db } from '@/lib/firebase';
import type { AppUser, Presensi, Sesi } from '@/types';
import { mapFirebaseError } from '@/utils/firebaseError';
import { checkAttendance } from '../services/checkAttendance';
import type { LocationSample } from '../services/locationService';
import { calculateDistanceMeters, validLabArea, type LabArea } from '../../../../functions/src/attendance/geo';

type Lab = Partial<LabArea> & { nama?: string; archived?: boolean };

export default function AttendanceScreen({ sesiId, user }: { sesiId: string; user: AppUser }) {
  const [session, setSession] = useState<Sesi>();
  const [loading, setLoading] = useState(true);
  const [location, setLocation] = useState<{ id: string; lab?: Lab }>();
  const [record, setRecord] = useState<Presensi | null>();
  const [excused, setExcused] = useState<boolean>();
  const [sample, setSample] = useState<LocationSample>();
  const [feedback, setFeedback] = useState('');
  const [readError, setReadError] = useState('');
  const [busy, setBusy] = useState(false);
  const lock = useRef(false);
  const onError = (error: unknown) => setReadError(mapFirebaseError(error));

  useEffect(() => subscribeToStudentSessions(user.uid, rows => setSession(rows.find(row => row.id === sesiId)),
    onError, setLoading), [user.uid, sesiId]);
  const labId = session?.lokasiId;
  useEffect(() => labId ? onSnapshot(doc(db, 'lokasiPraktikum', labId),
    snap => setLocation({ id: labId, lab: snap.data() }), onError) : undefined, [labId]);
  useEffect(() => subscribeToPresensi(sesiId, user.uid, setRecord, onError), [sesiId, user.uid]);
  useEffect(() => onSnapshot(ownSessionQuery('izin', user.uid, sesiId),
    snap => setExcused(snap.docs.some(row => row.get('status') === 'DITERIMA')), onError), [sesiId, user.uid]);

  const lab = location && location.id === labId ? location.lab : undefined;
  const area = !lab?.archived && validLabArea(lab) ? lab : undefined;
  const eligible = !!area && !readError && session?.status === 'DIBUKA' && record === null && excused === false;
  async function check(save: boolean) {
    if (!eligible || !area || lock.current) return;
    lock.current = true;
    setBusy(true);
    setSample(undefined);
    setFeedback('');
    try {
      const { sample: current, result } = await checkAttendance(sesiId, user, area, save);
      setSample(current);
      if (result) setFeedback(result.ok ? 'Presensi berhasil dicatat.' : result.message);
    } catch (error) {
      setFeedback(error instanceof Error ? error.message : 'Pemeriksaan lokasi gagal.');
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }

  let distance: number | undefined;
  if (sample && area) distance = calculateDistanceMeters(sample, area);
  const inside = distance !== undefined && area && distance <= area.radiusMeters;
  return <SafeAreaView style={{ flex: 1 }}><ScrollView contentContainerStyle={surface.page}>
    <Action label="‹ Kembali" variant="quiet" onPress={() => router.canGoBack() ? router.back() : router.replace('/')} />
    <ScreenHeading title="Presensi praktikum" />
    {readError ? <ScreenState title="Data presensi tidak tersedia" description={readError} tone="danger" /> :
      loading ? <ScreenState title="Memuat sesi…" loading /> : !session ? <ScreenState title="Sesi tidak tersedia untuk akun ini" /> : <>
        <Text style={type.heading}>{session.praktikum} · {session.kelasNama}</Text>
        <StatusBadge status={session.status} />
        <Text style={type.body}>{session.tanggal} · {session.jamMulai}–{session.jamSelesai} WIB</Text>
        <Text style={type.title}>{lab?.nama ?? session.lab}</Text>
        <Text style={type.body}>{area ? 'Radius presensi ' + area.radiusMeters + ' m'
          : labId && location?.id !== labId ? 'Memuat konfigurasi lab…'
            : 'Lokasi lab belum lengkap, sehingga presensi belum dapat dilakukan. Hubungi Asprak.'}</Text>
        {!excused && record === null && session.status !== 'DIBUKA' ? <Notice tone="warning"
          message={session.status === 'DITUTUP' ? 'Sesi sudah ditutup.'
            : session.status === 'DIBATALKAN' ? 'Sesi ini dibatalkan oleh Asprak.' : 'Presensi tersedia setelah Asprak membuka sesi.'} /> : null}
        {session.status === 'DIBATALKAN' ? null : excused ? <Notice message="Tidak hadir dengan izin" tone="info" /> :
          record ? <Notice message={'Presensi tercatat · ' + new Date(record.timestamp).toLocaleTimeString('id-ID')} tone="success" /> : <>
            <Text style={type.body}>{distance === undefined ? 'Lokasi belum diperiksa.' :
              (inside ? 'Di dalam radius' : 'Di luar radius') + ' · ' + distance.toFixed(1) + ' m dari pusat lab'}</Text>
            {sample ? <Text style={type.muted}>Akurasi {sample.accuracyMeters} m · {new Date(sample.timestamp).toLocaleTimeString('id-ID')}</Text> : null}
            <Action label={sample ? 'Periksa lokasi kembali' : 'Periksa lokasi'} disabled={!eligible || busy} onPress={() => void check(false)} />
            {inside ? <Action label="Simpan presensi" disabled={!eligible || busy} onPress={() => void check(true)} /> : null}
          </>}
        {feedback ? <Text accessibilityLiveRegion="polite" style={type.body}>{feedback}</Text> : null}
      </>}
  </ScrollView></SafeAreaView>;
}
