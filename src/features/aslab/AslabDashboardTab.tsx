import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { RefreshControl, ScrollView, StyleSheet, Text, View } from 'react-native';

import { Action, Notice, ScreenHeading, ScreenState, Segments, Stamp, type Tone } from '@/components/Interface';
import { color, space, surface, type } from '@/constants/design';
import {
  getDashboard, type AslabDashboard, type DashboardRange, type DashboardSession, type FinanceEntry, type LabStatus,
  type Money, type OpenSessionProgress, type SessionState,
} from './aslabService';

const RANGES = [{ key: 'day', label: 'Hari' }, { key: 'week', label: 'Minggu' }, { key: 'month', label: 'Bulan' }] as const;
const REFRESH_MS = 30_000;

const money = new Intl.NumberFormat('id-ID', { style: 'currency', currency: 'IDR', maximumFractionDigits: 0 });
const dayLabel = new Intl.DateTimeFormat('id-ID', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
const timeLabel = new Intl.DateTimeFormat('id-ID', { hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Jakarta' });

const todayKey = () => new Date(Date.now() + 7 * 3_600_000).toISOString().slice(0, 10);

function shift(date: string, range: DashboardRange, step: number) {
  const value = new Date(date + 'T00:00:00Z');
  // Bulan digeser dari tanggal 1 agar 31 Januari tidak melompati Februari.
  if (range === 'month') value.setUTCMonth(value.getUTCMonth() + step, 1);
  else value.setUTCDate(value.getUTCDate() + step * (range === 'week' ? 7 : 1));
  return value.toISOString().slice(0, 10);
}

const formatDay = (date: string) => dayLabel.format(new Date(date + 'T00:00:00Z'));
const momentLabel = new Intl.DateTimeFormat('id-ID', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Jakarta' });
const PREVIEW = 5;

const SESSION_STATES: Record<SessionState, { label: string; tone: Tone }> = {
  berlangsung: { label: 'Sedang berlangsung', tone: 'success' }, 'akan-datang': { label: 'Akan datang', tone: 'info' },
  selesai: { label: 'Selesai', tone: 'neutral' }, 'tidak-dibuka': { label: 'Tidak dibuka', tone: 'warning' },
  dibatalkan: { label: 'Dibatalkan', tone: 'danger' },
};
const BILL_STATES: Record<FinanceEntry['status'], { label: string; tone: Tone }> = {
  menunggu: { label: 'Belum dibayar', tone: 'warning' }, lunas: { label: 'Lunas', tone: 'success' },
  gagal: { label: 'Pembayaran gagal', tone: 'danger' }, dibebaskan: { label: 'Dibebaskan', tone: 'info' },
  tinjau: { label: 'Perlu tinjauan manual', tone: 'warning' },
};

/** Rekap kehadiran, atau jumlah peserta saja bila presensi tidak dapat dibaca. */
function Attendance({ session, absent }: { session: OpenSessionProgress; absent?: boolean }) {
  const { peserta, hadir, terlambat, izin } = session;
  if (hadir === null || terlambat === null || izin === null) {
    return <><Stamp label={`Peserta ${peserta}`} /><Stamp label="Rekap kehadiran tidak tersedia" /></>;
  }
  return <>
    <Stamp label={`Hadir ${hadir} dari ${peserta}`} tone="success" />
    <Stamp label={`Terlambat ${terlambat}`} tone="warning" />
    <Stamp label={`Izin disetujui ${izin}`} tone="info" />
    {absent ? <Stamp label={`Belum hadir ${Math.max(0, peserta - hadir - izin)}`} /> : null}
  </>;
}

const when = (session: DashboardSession) => `${formatDay(session.tanggal)}, ${session.jamMulai}–${session.jamSelesai}`;

/** Daftar panjang dibuka bertahap agar ringkasan tetap mudah dipindai. */
function Records<T>({ title, empty, items, total, render }: {
  title: string; empty: string; items: T[]; total: number; render: (item: T) => ReactNode;
}) {
  const [all, setAll] = useState(false);
  const shown = all ? items : items.slice(0, PREVIEW);
  return <>
    <Text accessibilityRole="header" style={type.heading}>{title} ({total})</Text>
    {items.length ? shown.map(render) : <Text style={type.muted}>{empty}</Text>}
    {items.length > PREVIEW ? <Action variant="quiet" onPress={() => setAll(value => !value)}
      label={all ? 'Ringkas daftar' : `Tampilkan ${items.length} data`} /> : null}
    {total > items.length ? <Text style={type.muted}>
      Hanya {items.length} data pertama yang ditampilkan. Persempit periode untuk melihat sisanya.
    </Text> : null}
  </>;
}

function LabCard({ lab }: { lab: LabStatus }) {
  const place = lab.latitude === null || lab.longitude === null ? 'Koordinat belum diisi'
    : `Koordinat ${lab.latitude}, ${lab.longitude}`;
  return (
    <View style={[surface.panel, styles.card]}>
      <Text style={type.title}>{lab.nama}</Text>
      <Text style={type.muted}>{lab.praktikum} · {place} · radius {lab.radiusMeters ?? '—'} m · toleransi {lab.gracePeriodMinutes ?? '—'} menit</Text>
      <View style={styles.stamps}>
        <Stamp label={lab.berlangsung.length ? 'Sedang berlangsung' : 'Tidak ada sesi dibuka'}
          tone={lab.berlangsung.length ? 'success' : 'neutral'} />
      </View>
      {lab.berlangsung.map(session => <Text key={session.sesiId} style={type.body}>
        {session.praktikum} · {session.kelasNama} · {session.jamMulai}–{session.jamSelesai}
      </Text>)}
      <Text style={type.muted}>{lab.berikutnya
        ? `Berikutnya: ${lab.berikutnya.kelasNama} · ${when(lab.berikutnya)}` : 'Belum ada jadwal berikutnya.'}</Text>
    </View>
  );
}

function Figure({ label, value, basis }: { label: string; value: Money; basis: string }) {
  return (
    <View style={[surface.panel, styles.figure]}>
      <Text style={type.label}>{label}</Text>
      <Text style={type.heading}>{money.format(value.amount)}</Text>
      <Text style={type.muted}>{value.count} tagihan · {basis}</Text>
    </View>
  );
}

function Count({ label, value }: { label: string; value: number | null }) {
  return (
    <View style={[surface.panel, styles.count]}>
      <Text style={type.heading}>{value ?? '—'}</Text>
      <Text style={type.muted}>{label}</Text>
    </View>
  );
}

export function AslabDashboardTab() {
  const [range, setRange] = useState<DashboardRange>('day');
  const [date, setDate] = useState(todayKey);
  const [tick, setTick] = useState(0);
  const [answer, setAnswer] = useState<{ key: string; report?: AslabDashboard; error: string }>();
  const request = `${range}|${date}|${tick}`;
  const reload = useCallback(() => setTick(value => value + 1), []);

  useEffect(() => {
    let current = true;
    void getDashboard(range, date).then(result => {
      // Jawaban permintaan lama diabaikan agar periode yang tampil sesuai pilihan terakhir.
      if (!current) return;
      setAnswer(previous => result.ok
        ? { key: request, report: result.data, error: '' }
        : { key: request, report: previous?.report, error: result.message });
    });
    return () => { current = false; };
  }, [range, date, request]);

  const loading = answer?.key !== request;
  const error = loading ? '' : answer?.error ?? '';
  const report = answer?.report;

  const hasOpenSessions = Boolean(report?.activity.sesiDibuka.length);
  useEffect(() => {
    if (!hasOpenSessions) return;
    const timer = setInterval(reload, REFRESH_MS);
    return () => clearInterval(timer);
  }, [hasOpenSessions, reload]);

  // Ringkasan periode lain tidak ditampilkan di bawah pilihan yang baru.
  const current = report && report.range === range && report.from <= date && date <= report.to ? report : undefined;
  const activity = current?.activity;
  const finance = current?.finance;

  return (
    <ScrollView contentContainerStyle={[surface.page, surface.column]}
      refreshControl={<RefreshControl refreshing={loading && Boolean(report)} onRefresh={reload} tintColor={color.cobalt} />}>
      <ScreenHeading title="Dashboard Aslab">
        <Segments items={RANGES} selected={range} onChange={setRange} label="Rentang waktu" />
        <View style={styles.period}>
          <Action label="‹ Sebelumnya" variant="quiet" onPress={() => setDate(value => shift(value, range, -1))} />
          <Action label="Hari ini" variant="quiet" disabled={date === todayKey()} onPress={() => setDate(todayKey())} />
          <Action label="Berikutnya ›" variant="quiet" onPress={() => setDate(value => shift(value, range, 1))} />
        </View>
        {current ? <Text style={type.title}>
          {current.from === current.to ? formatDay(current.from) : `${formatDay(current.from)} – ${formatDay(current.to)}`}
        </Text> : null}
        <Text style={type.muted}>Waktu Indonesia Barat. Minggu dimulai hari Senin.</Text>
      </ScreenHeading>

      {error ? <View style={styles.group}>
        <Notice message={error} />
        <Action label="Coba lagi" variant="secondary" busy={loading} onPress={reload} />
      </View> : null}
      {!current && !error ? <ScreenState title="Memuat ringkasan…" loading /> : null}

      {activity && current ? <>
        {finance === null ? <Notice tone="info"
          message="Cloud Functions belum tersedia. Ringkasan dihitung di aplikasi; kehadiran, izin, dan keuangan tidak ditampilkan." /> : null}
        <Text accessibilityRole="header" style={type.heading}>Sedang berlangsung</Text>
        {activity.sesiDibuka.length ? activity.sesiDibuka.map(session => (
          <View key={session.sesiId} style={[surface.panel, styles.card]}>
            <Text style={type.title}>{session.praktikum} · {session.kelasNama}</Text>
            <Text style={type.muted}>{session.lab} · {session.jamMulai}–{session.jamSelesai}</Text>
            <View style={styles.stamps}>
              <Attendance session={session} absent />
            </View>
          </View>
        )) : <Text style={type.muted}>Tidak ada sesi yang sedang dibuka.</Text>}

        <Text accessibilityRole="header" style={type.heading}>Kegiatan</Text>
        <Text style={type.muted}>Sesi dihitung menurut tanggal jadwalnya pada periode ini. Jumlah lain adalah keadaan sekarang.</Text>
        <View style={styles.grid}>
          <Count label="Laboratorium aktif" value={activity.lab} />
          <Count label="Sesi terjadwal" value={activity.sesiDijadwalkan} />
          <Count label="Sesi selesai" value={activity.sesiSelesai} />
          <Count label="Izin menunggu" value={activity.izinMenunggu} />
          <Count label="Kelas aktif" value={activity.kelas} />
          <Count label="Kelas tanpa Asprak" value={activity.kelasTanpaAsprak} />
          <Count label="Asprak bertugas" value={activity.asprak} />
          <Count label="Praktikan" value={activity.praktikan} />
        </View>

        <Text accessibilityRole="header" style={type.heading}>Status laboratorium</Text>
        {current.labs.length ? current.labs.map(lab => <LabCard key={lab.id} lab={lab} />)
          : <Text style={type.muted}>Belum ada laboratorium aktif.</Text>}

        <Records key={'jadwal' + current.from + current.range} title="Jadwal pada periode ini"
          empty="Tidak ada sesi berlangsung atau akan datang pada periode ini." items={current.schedule}
          total={current.scheduleTotal} render={session => (
            <View key={session.sesiId} style={[surface.panel, styles.card]}>
              <Text style={type.title}>{session.praktikum} · {session.kelasNama}</Text>
              <Text style={type.muted}>{session.lab} · {when(session)}</Text>
              <View style={styles.stamps}><Stamp {...SESSION_STATES[session.state]} /></View>
            </View>
          )} />

        <Records key={'riwayat' + current.from + current.range} title="Riwayat kegiatan"
          empty="Belum ada kegiatan yang sudah lewat pada periode ini." items={current.history}
          total={current.historyTotal} render={session => (
            <View key={session.sesiId} style={[surface.panel, styles.card]}>
              <Text style={type.title}>{session.praktikum} · {session.kelasNama}</Text>
              <Text style={type.muted}>{session.lab} · {when(session)}</Text>
              <View style={styles.stamps}>
                <Stamp {...SESSION_STATES[session.state]} />
                {session.state === 'selesai' ? <Attendance session={session} /> : null}
              </View>
            </View>
          )} />

        <Text accessibilityRole="header" style={type.heading}>Keuangan denda</Text>
        {finance ? <>
        <Figure label="Denda diterbitkan" value={finance.issued} basis="menurut tanggal tagihan dibuat" />
        {finance.issuedWaived.count ? <Text style={type.muted}>
          Dibebaskan atau dibatalkan dari tagihan periode ini: {finance.issuedWaived.count} ({money.format(finance.issuedWaived.amount)}).
        </Text> : null}
        <Figure label="Dana diterima" value={finance.received} basis="menurut tanggal pembayaran terverifikasi" />
        <Figure label="Belum dibayar" value={finance.outstanding} basis="seluruh tagihan aktif saat ini" />
        {finance.simulated.count ? <Notice tone="info"
          message={`Dana diterima di atas mencakup ${finance.simulated.count} transaksi simulasi lokal (${money.format(finance.simulated.amount)}) yang bukan uang sungguhan.`} /> : null}
        {finance.reviewRequired ? <Notice tone="warning"
          message={`${finance.reviewRequired} tagihan perlu ditinjau manual karena dibayar lalu dibebaskan.`} /> : null}
        {finance.duplicatePayments ? <Notice tone="warning"
          message={`${finance.duplicatePayments} pembayaran ganda perlu ditinjau manual.`} /> : null}
        <Records key={'uang' + current.from + current.range} title="Riwayat keuangan"
          empty="Tidak ada tagihan terbit atau pembayaran terverifikasi pada periode ini." items={finance.history}
          total={finance.historyTotal} render={entry => (
            <View key={entry.id} style={[surface.panel, styles.card]}>
              <Text style={type.title}>
                {entry.jenis === 'terbit' ? 'Denda diterbitkan' : 'Pembayaran diterima'} · {money.format(entry.nominal)}
              </Text>
              <Text style={type.body}>{entry.nama}</Text>
              <Text style={type.muted}>
                {[entry.praktikum, entry.kelasNama].filter(Boolean).join(' · ')} · {momentLabel.format(entry.waktu)} WIB
              </Text>
              <View style={styles.stamps}>
                <Stamp {...BILL_STATES[entry.status]} />
                {entry.simulasi ? <Stamp label="Simulasi lokal" tone="info" /> : null}
              </View>
            </View>
          )} />
        </> : <Text style={type.muted}>Tidak tersedia tanpa Cloud Functions.</Text>}
        <Text style={type.muted}>
          Cakupan: {current.courses.join(', ')}. Diperbarui {timeLabel.format(new Date(current.generatedAt))} WIB.
          Pembayaran memakai Duitku Sandbox, bukan uang asli.
        </Text>
      </> : null}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  period: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', gap: space.xs },
  group: { gap: space.sm },
  card: { padding: space.inset, gap: space.sm },
  stamps: { flexDirection: 'row', flexWrap: 'wrap', gap: space.xs },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
  count: { flexGrow: 1, flexBasis: '30%', minWidth: 96, padding: space.md, gap: space.xs },
  figure: { padding: space.inset, gap: space.xs },
});
