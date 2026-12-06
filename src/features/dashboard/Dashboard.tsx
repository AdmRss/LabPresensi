import { useEffect, useMemo, useState } from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';

import { Action, ScreenHeading, ScreenState, Stamp } from '@/components/Interface';
import { PermitBadge, StatusBadge } from '@/components/StatusBadge';
import { color, space, surface, type } from '@/constants/design';
import { useAuth } from '@/features/auth/AuthContext';
import { subscribeAsistenAttendance } from './dashboardService';
import { subscribeToMyIzin, subscribeToAsistenIzin } from '@/features/izin/services/izinService';
import { subscribeToStudentSessions } from '@/features/jadwal/services/jadwalService';
import { UnenrolledState } from '@/features/jadwal/UnenrolledState';
import { subscribeHistory, type HistoryRow } from '@/features/rekap/rekapService';
import { subscribeKelas } from '@/features/kelola/kelolaService';
import { lapsed } from '@/features/kelola/sessionClock';
import { subscribeSesiList } from '@/features/kelola/sesiService';
import { useScheduleClock } from '@/features/kelola/useScheduleClock';
import type { Izin, Kelas, Presensi, Sesi } from '@/types';
import { mapFirebaseError } from '@/utils/firebaseError';

export function PraktikanDashboard({
  onOpenPraktikum,
  onOpenSession,
  onOpenMap,
}: {
  onOpenPraktikum: (section: 'JADWAL' | 'RIWAYAT' | 'IZIN_SAYA' | 'TAGIHAN') => void;
  onOpenSession: (sessionId: string) => void;
  onOpenMap: (locationId: string) => void;
}) {
  const { user } = useAuth();
  const [sessions, setSessions] = useState<Sesi[]>([]);
  const [classes, setClasses] = useState<Kelas[]>([]);
  const [history, setHistory] = useState<HistoryRow[]>();
  const [requests, setRequests] = useState<Izin[]>();
  const [loading, setLoading] = useState(true);
  const [historyLoading, setHistoryLoading] = useState(true);
  const [permissionLoading, setPermissionLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!user || user.role !== 'praktikan') return;
    return subscribeToStudentSessions(
      user.uid,
      setSessions,
      snapshotError => { setError(mapFirebaseError(snapshotError)); setLoading(false); },
      setLoading,
      setClasses,
    );
  }, [user]);

  useEffect(() => {
    if (!user || user.role !== 'praktikan') return;
    return subscribeHistory(
      user.uid,
      rows => { setHistory(rows); setHistoryLoading(false); },
      snapshotError => { setError(mapFirebaseError(snapshotError)); setHistoryLoading(false); },
    );
  }, [user]);

  useEffect(() => {
    if (!user || user.role !== 'praktikan') return;
    return subscribeToMyIzin(
      user.uid,
      rows => { setRequests(rows); setPermissionLoading(false); },
      snapshotError => { setError(mapFirebaseError(snapshotError)); setPermissionLoading(false); },
    );
  }, [user]);

  const now = useScheduleClock();
  const liveSessions = sessions.filter(row => row.status === 'DIBUKA');
  const upcomingSessions = [...sessions]
    .filter(row => row.status === 'BELUM_DIBUKA' && !lapsed(row, now))
    .sort((a, b) => `${a.tanggal}T${a.jamMulai}`.localeCompare(`${b.tanggal}T${b.jamMulai}`));
  const activeSession = liveSessions[0];
  const nextSession = upcomingSessions[0];
  const activeLocationId = activeSession?.lokasiId;
  const nextLocationId = nextSession?.lokasiId;
  const waitingPermissions = (requests ?? []).filter(row => row.status === 'MENUNGGU'
    && !sessions.some(session => session.id === row.sesiId && session.status === 'DIBATALKAN')).length;
  const recentHistory = (history ?? []).slice(0, 3);
  const labCount = new Set(sessions.map(row => row.lab).filter(Boolean)).size;

  return (
    <ScrollView contentContainerStyle={surface.page}>
      <ScreenHeading title="Beranda" />
      {error ? <ScreenState title="Ringkasan praktikum tidak tersedia" description={error} tone="danger" />
        : loading || historyLoading || permissionLoading ? (
        <ScreenState title="Memuat ringkasan praktikum…" loading />
      ) : !classes.length && !history?.length && !requests?.length ? (
        <UnenrolledState />
      ) : (
        <>
          <View style={styles.summaryGrid}>
            <SummaryCard label="Laboratorium" value={labCount} />
            <SummaryCard label="Kelas" value={classes.length} />
            <SummaryCard label="Jadwal aktif" value={sessions.filter(row => (row.status === 'BELUM_DIBUKA' || row.status === 'DIBUKA') && !lapsed(row, now)).length} />
            <SummaryCard label="Sesi dibuka" value={liveSessions.length} />
          </View>

          <View style={styles.section}>
            <Text accessibilityRole="header" style={type.heading}>Sesi saat ini</Text>
            {activeSession ? (
              <SessionSummary session={activeSession} current
                onOpen={() => onOpenSession(activeSession.id)}
                onMap={activeLocationId ? () => onOpenMap(activeLocationId) : undefined} />
            ) : (
              <ScreenState title="Tidak ada sesi yang sedang berlangsung" description="Presensi tersedia setelah Asprak membuka sesi." />
            )}
          </View>

          <View style={styles.section}>
            <Text accessibilityRole="header" style={type.heading}>Jadwal berikutnya</Text>
            {nextSession ? <SessionSummary session={nextSession}
              onOpen={() => onOpenSession(nextSession.id)}
              onMap={nextLocationId ? () => onOpenMap(nextLocationId) : undefined} /> : (
              <ScreenState title="Belum ada jadwal berikutnya" description="Jadwal akan tampil setelah Asprak menambahkan sesi." />
            )}
          </View>

          <View style={styles.section}>
            <View style={styles.sectionHeading}>
              <Text accessibilityRole="header" style={type.heading}>Aktivitas presensi</Text>
              <Stamp label={`${history?.length ?? 0} sesi`} tone="info" />
            </View>
            {recentHistory.length ? recentHistory.map(row => (
              <View key={row.id} style={[surface.panel, styles.activityRow]}>
                <View style={styles.activityText}>
                  <Text style={type.title}>{row.label}</Text>
                  <Text style={type.muted}>{row.date} · {row.status}</Text>
                </View>
                <Text style={type.mono}>{row.time ? new Date(row.time).toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' }) : '—'}</Text>
              </View>
            )) : <ScreenState title="Belum ada aktivitas presensi" />}
          </View>

          <View style={styles.section}>
            <View style={styles.sectionHeading}>
              <Text accessibilityRole="header" style={type.heading}>Ringkasan izin</Text>
              <Stamp label={`${waitingPermissions} menunggu`} tone={waitingPermissions ? 'warning' : 'neutral'} />
            </View>
            {requests?.length ? (
              requests.slice(0, 3).map(row => (
                <View key={row.id} style={[surface.panel, styles.activityRow]}>
                  <View style={styles.activityText}>
                    <Text style={type.title}>{row.sesiLabel}</Text>
                  </View>
                  <PermitBadge status={row.status} />
                </View>
              ))
            ) : <ScreenState title="Belum ada pengajuan izin" />}
          </View>

          <Action label="Buka jadwal praktikum" onPress={() => onOpenPraktikum('JADWAL')} />
          <Action label="Lihat denda dan pembayaran" variant="secondary" onPress={() => onOpenPraktikum('TAGIHAN')} />
        </>
      )}
    </ScrollView>
  );
}

export function AsistenDashboard({ onOpenKelola, onOpenRekap, onOpenIzin }: {
  onOpenKelola: (sessionId?: string) => void;
  onOpenRekap: () => void;
  onOpenIzin: () => void;
}) {
  const { user } = useAuth();
  const [classes, setClasses] = useState<Kelas[]>();
  const [sessions, setSessions] = useState<Sesi[]>();
  const [requests, setRequests] = useState<Izin[]>();
  const [attendance, setAttendance] = useState<Presensi[]>();
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!user || user.role !== 'asprak') return;
    return subscribeKelas(user.uid, setClasses, message => setError(message));
  }, [user]);

  useEffect(() => {
    if (!user || user.role !== 'asprak') return;
    return subscribeSesiList(user.uid, setSessions, setError);
  }, [user]);

  useEffect(() => {
    if (!user || user.role !== 'asprak') return;
    return subscribeToAsistenIzin(user.uid, setRequests, snapshotError => setError(mapFirebaseError(snapshotError)));
  }, [user]);

  useEffect(() => {
    if (!user || user.role !== 'asprak') return;
    return subscribeAsistenAttendance(user.uid, setAttendance, snapshotError => setError(mapFirebaseError(snapshotError)));
  }, [user]);

  const now = useScheduleClock();
  const visibleSessions = (sessions ?? []).filter(row => !row.archived);
  const activeSessions = visibleSessions.filter(row => row.status === 'DIBUKA');
  const upcomingSessions = visibleSessions
    .filter(row => row.status === 'BELUM_DIBUKA' && !lapsed(row, now))
    .sort((a, b) => `${a.tanggal}T${a.jamMulai}`.localeCompare(`${b.tanggal}T${b.jamMulai}`));
  const assignedStudents = useMemo(() => new Set((classes ?? []).flatMap(row => row.pesertaUids)).size, [classes]);
  const laboratories = new Set(visibleSessions.map(row => row.lab).filter(Boolean)).size;
  const waitingPermissions = (requests ?? []).filter(row => row.status === 'MENUNGGU'
    && !visibleSessions.some(session => session.id === row.sesiId && session.status === 'DIBATALKAN')).length;
  const loading = classes === undefined || sessions === undefined || attendance === undefined || requests === undefined;

  return (
    <ScrollView contentContainerStyle={surface.page}>
      <ScreenHeading title="Beranda Asprak" />
      {error ? <ScreenState title="Ringkasan Asprak tidak tersedia" description={error} tone="danger" />
        : loading ? <ScreenState title="Memuat ringkasan Asprak…" loading /> : (
        <>
          <View style={styles.summaryGrid}>
            <SummaryCard label="Laboratorium" value={laboratories} />
            <SummaryCard label="Kelas" value={classes?.length ?? 0} />
            <SummaryCard label="Praktikan" value={assignedStudents} />
            <SummaryCard label="Sesi aktif" value={activeSessions.length} />
          </View>

          {classes?.length ? null : <ScreenState title="Belum ada kelas yang ditugaskan"
            description="Asisten Lab menugaskan kelas dan laboratorium Anda." />}
          <View style={styles.section}>
            <Text accessibilityRole="header" style={type.heading}>Sesi sedang berlangsung</Text>
            {activeSessions.length ? activeSessions.map(row => <SessionSummary key={row.id} session={row} current
              onOpen={() => onOpenKelola(row.id)} />) : (
              <ScreenState title="Tidak ada sesi aktif" description="Buka sesi praktikum dari menu Kelola." />
            )}
          </View>

          <View style={styles.section}>
            <Text accessibilityRole="header" style={type.heading}>Jadwal berikutnya</Text>
            {upcomingSessions[0] ? <SessionSummary session={upcomingSessions[0]}
              onOpen={() => onOpenKelola(upcomingSessions[0].id)} /> : (
              <ScreenState title="Belum ada jadwal berikutnya" />
            )}
          </View>

          <View style={styles.section}>
            <View style={styles.sectionHeading}>
              <Text accessibilityRole="header" style={type.heading}>Aktivitas presensi terbaru</Text>
              <Stamp label={`${attendance?.length ?? 0} tercatat`} tone="success" />
            </View>
            {attendance?.length ? attendance.slice(0, 5).map(row => (
              <View key={row.id} style={[surface.panel, styles.activityRow]}>
                <View style={styles.activityText}>
                  <Text style={type.title}>{row.nama}</Text>
                  <Text style={type.muted}>{sessions?.find(item => item.id === row.sesiId)?.praktikum ?? 'Sesi praktikum'}</Text>
                </View>
                <Text style={type.mono}>{row.timestamp ? new Date(row.timestamp).toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' }) : '—'}</Text>
              </View>
            )) : <ScreenState title="Belum ada aktivitas presensi" />}
          </View>

          <View style={styles.section}>
            <View style={styles.sectionHeading}>
              <Text accessibilityRole="header" style={type.heading}>Pengajuan izin</Text>
              <Stamp label={`${waitingPermissions} menunggu`} tone={waitingPermissions ? 'warning' : 'neutral'} />
            </View>
            {requests?.length ? requests.slice(0, 3).map(row => (
              <View key={row.id} style={[surface.panel, styles.activityRow]}>
                <View style={styles.activityText}>
                  <Text style={type.title}>{row.nama}</Text>
                  <Text style={type.muted}>{row.sesiLabel}</Text>
                </View>
                <PermitBadge status={row.status} />
              </View>
            )) : <ScreenState title="Belum ada pengajuan izin" />}
          </View>

          <Action label="Kelola sesi praktikum" onPress={() => onOpenKelola()} />
          <View style={styles.quickActions}>
            <Action label="Lihat rekap presensi" variant="secondary" onPress={onOpenRekap} />
            <Action label="Periksa pengajuan izin" variant="secondary" onPress={onOpenIzin} />
          </View>
        </>
      )}
    </ScrollView>
  );
}

function SummaryCard({ label, value }: { label: string; value: number }) {
  return (
    <View style={[surface.panel, styles.summaryCard]}>
      <Text style={styles.summaryValue}>{value}</Text>
      <Text style={type.muted}>{label}</Text>
    </View>
  );
}

function SessionSummary({ session, current = false, onOpen, onMap }: {
  session: Sesi;
  current?: boolean;
  onOpen?: () => void;
  onMap?: () => void;
}) {
  return (
    <View style={[surface.panel, styles.sessionCard]}>
      <View style={styles.sessionHeading}>
        <View style={styles.sessionText}>
          <Text style={type.title}>{session.praktikum}</Text>
          <Text style={type.muted}>{session.kelasNama} · {session.lab}</Text>
          <Text style={type.mono}>{session.tanggal} · {session.jamMulai}–{session.jamSelesai}</Text>
        </View>
        <StatusBadge status={current ? 'DIBUKA' : session.status} />
      </View>
      {onOpen || onMap ? (
        <View style={styles.sessionActions}>
          {onOpen ? <Action label="Lihat detail sesi" variant="secondary" onPress={onOpen} /> : null}
          {onMap ? <Action label="Lihat peta" variant="quiet" onPress={onMap} /> : null}
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  summaryGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
  summaryCard: { flexGrow: 1, flexBasis: 140, minHeight: 92, justifyContent: 'center', alignItems: 'flex-start', padding: space.inset, gap: space.xs },
  summaryValue: { color: color.ink, fontSize: 28, lineHeight: 34, fontWeight: '800' },
  section: { gap: space.sm },
  quickActions: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
  sectionHeading: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: space.sm },
  sessionCard: { gap: space.sm, padding: space.inset },
  sessionHeading: { flexDirection: 'row', alignItems: 'center', gap: space.md },
  sessionText: { flex: 1, minWidth: 0, gap: space.xs },
  sessionActions: { flexDirection: 'row', flexWrap: 'wrap', gap: space.xs },
  activityRow: { flexDirection: 'row', alignItems: 'center', gap: space.md, padding: space.inset },
  activityText: { flex: 1, minWidth: 0, gap: space.xs },
});
