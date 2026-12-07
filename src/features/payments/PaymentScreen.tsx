import { openBrowserAsync } from 'expo-web-browser';
import { useEffect, useRef, useState } from 'react';
import { FlatList, StyleSheet, Text, View } from 'react-native';
import { Action, Notice, ScreenHeading, ScreenState, Segments, Stamp } from '@/components/Interface';
import { space, surface, type } from '@/constants/design';
import { useAuth } from '@/features/auth/AuthContext';
import { mapCallableError } from '@/utils/firebaseError';
import { checkPaymentStatus, getCheckoutUrl, subscribePayments, type PaymentRow } from './paymentService';

type Props = { bills: string; payments: string; initialBillId?: string };
const money = new Intl.NumberFormat('id-ID', { style: 'currency', currency: 'IDR', maximumFractionDigits: 0 });
const date = new Intl.DateTimeFormat('id-ID', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Jakarta' });
const sections = [{ key: 'bills', label: 'Tagihan' }, { key: 'payments', label: 'Riwayat' }] as const;

export function PaymentScreen(props: Props) {
  const { user, loading } = useAuth();
  if (loading) return <ScreenState loading title="Memuat akun…" />;
  if (user?.role !== 'praktikan') return <ScreenState title="Tagihan hanya tersedia untuk praktikan." />;
  return <PaymentList key={JSON.stringify([user.uid, props.initialBillId])} {...props} uid={user.uid} />;
}

function PaymentList({ bills, payments, initialBillId, uid }: Props & { uid: string }) {
  const [section, setSection] = useState<'bills' | 'payments'>('bills');
  const [detail, setDetail] = useState(initialBillId);
  const [reload, setReload] = useState(0);
  const [result, setResult] = useState<{ path: string; rows: PaymentRow[]; cached: boolean }>();
  const [errorPath, setErrorPath] = useState<string>();
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [mockOrder, setMockOrder] = useState<{ billId: string; orderId: string }>();
  const checkingOut = useRef(false);
  const mounted = useRef(false);
  const history = section === 'payments';
  const path = history ? payments : bills;
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);
  useEffect(() => {
    return subscribePayments(path, history, uid, (rows, cached) => {
      setErrorPath(undefined);
      setResult({ path, rows, cached });
    }, () => setErrorPath(path));
  }, [path, history, uid, reload]);
  async function pay(id: string) {
    if (checkingOut.current) return;
    checkingOut.current = true;
    setBusy(true);
    setError('');
    setMockOrder(undefined);
    try {
      const checkout = await getCheckoutUrl(id, uid);
      if (!mounted.current) return;
      if (checkout.mode === 'mock') setMockOrder({ billId: id, orderId: checkout.orderId });
      else await openBrowserAsync(checkout.url, { windowName: '_self' });
    } catch (cause) {
      if (mounted.current) setError(cause instanceof Error ? cause.message : 'Checkout belum tersedia. Silakan coba lagi.');
    } finally {
      checkingOut.current = false;
      if (mounted.current) setBusy(false);
    }
  }
  async function refresh(id: string) {
    if (checkingOut.current) return;
    checkingOut.current = true;
    setBusy(true);
    setError('');
    try {
      await checkPaymentStatus(id);
    } catch (cause) {
      if (mounted.current) setError(mapCallableError(cause));
    } finally {
      checkingOut.current = false;
      if (mounted.current) setBusy(false);
    }
  }
  const loaded = result?.path === path ? result : undefined;
  const readError = errorPath === path;
  const rows = detail ? loaded?.rows.filter(row => row.billId === detail) : loaded?.rows;
  return <FlatList contentContainerStyle={surface.page} data={readError ? [] : rows ?? []} keyExtractor={row => row.id}
    ListHeaderComponent={<View style={styles.header}>
      <ScreenHeading title={detail ? 'Rincian tagihan' : 'Denda praktikum'} />
      {detail ? <Action variant="quiet" label="Semua tagihan" onPress={() => { setDetail(undefined); setError(''); }} /> :
        <Segments items={sections} selected={section} label="Denda praktikum" onChange={next => { setSection(next); setError(''); }} />}
      {loaded?.cached ? <Notice tone="warning" message="Menunggu sinkronisasi tagihan dengan server." /> : null}
      {error ? <Notice message={error} /> : null}
    </View>}
    ListEmptyComponent={readError ? <ScreenState title="Data pembayaran gagal dimuat" tone="danger">
      <Action label="Muat ulang" onPress={() => { setErrorPath(undefined); setResult(undefined); setReload(value => value + 1); }} />
    </ScreenState> : !loaded || loaded.cached ? <ScreenState title="Memuat data pembayaran…" loading /> :
      <ScreenState title={detail ? 'Tagihan tidak ditemukan' : history ? 'Belum ada transaksi pembayaran' : 'Belum ada tagihan denda'} />}
    renderItem={({ item }) => <View style={[surface.panel, styles.card]}>
      <Text accessibilityRole="header" style={type.title}>{item.session}</Text>
      <Text style={type.heading}>{money.format(item.amount)}</Text>
      <Text style={type.muted}>Tagihan · {date.format(item.billed)} WIB</Text>
      {history ? <Text style={type.body}>Transaksi · {date.format(item.created)} WIB</Text> : null}
      <Stamp label={item.status === 'waived' ? (history ? 'Checkout dibatalkan karena izin' : 'Denda dibebaskan') : item.status === 'success' ? 'Lunas' : item.status === 'failed' ? 'Pembayaran gagal' : 'Menunggu pembayaran'}
        tone={item.status === 'success' ? 'success' : item.status === 'failed' ? 'danger' : 'warning'} />
      {item.reviewRequired ? <Notice message="Izin disetujui setelah pembayaran. Selisih menunggu peninjauan manual." tone="info" /> : null}
      {detail ? <>
        <Text selectable style={type.body}>Referensi presensi · {item.attendance}</Text>
        {item.recorded != null ? <Text style={type.body}>Presensi tercatat · {date.format(item.recorded)} WIB</Text> : null}
        {item.lateMs != null ? <Text style={type.body}>Melewati batas toleransi · {Math.ceil(item.lateMs / 60_000)} menit</Text> : null}
        {mockOrder?.billId === item.id && (item.status === 'pending' || item.status === 'failed') ?
          <Text selectable style={type.body}>Order simulasi · {mockOrder.orderId}</Text> : null}
        {(item.status === 'pending' || item.status === 'failed') ? <>
          <Action label="Bayar melalui Duitku Sandbox" busy={busy} disabled={loaded?.cached} onPress={() => void pay(item.id)} />
          <Action variant="secondary" label="Cek status pembayaran" disabled={busy || loaded?.cached} onPress={() => void refresh(item.id)} />
        </> : null}
      </> : <Action variant="secondary" label="Lihat rincian tagihan" onPress={() => { setSection('bills'); setDetail(item.billId); }} />}
    </View>} />;
}

const styles = StyleSheet.create({
  header: { gap: space.md }, card: { gap: space.sm, padding: space.inset },
});
