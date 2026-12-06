import { useEffect, useState } from 'react';
import { FlatList, StyleSheet, Text, TextInput, View } from 'react-native';
import { scheduledTime } from '@/features/kelola/sessionClock';
import { useScheduleClock } from '@/features/kelola/useScheduleClock';
import { Action, Field, FieldGroup, Notice, ScreenHeading, ScreenState } from '@/components/Interface';
import { PermitBadge } from '@/components/StatusBadge';
import { color, space, surface, type } from '@/constants/design';
import { useAuth } from '@/features/auth/AuthContext';
import type { Izin, Sesi } from '@/types';
import { mapFirebaseError } from '@/utils/firebaseError';
import { submitIzin, validReason, subscribeToEligibleSessions, subscribeToMyIzin } from './services/izinService';

export function IzinSayaTab({ notificationPermissionId }: { notificationPermissionId?: string } = {}) {
  const [focusedId, setFocusedId] = useState(notificationPermissionId);
  const { user, loading: authLoading } = useAuth();
  const [sessions, setSessions] = useState<Sesi[]>([]);
  const [cancelled, setCancelled] = useState<string[]>([]);
  const [requests, setRequests] = useState<Izin[]>([]);
  const [selectedSessionId, setSelectedSessionId] = useState('');
  const [sessionSearch, setSessionSearch] = useState('');
  const [reason, setReason] = useState('');
  const now = useScheduleClock();
  const upcoming = sessions.filter(row => row.status === 'BELUM_DIBUKA' && (row.startAt?.toMillis() ?? scheduledTime(row.tanggal, row.jamMulai)) > now);
  const filteredUpcoming = upcoming.filter(row => {
    const haystack = `${row.praktikum} ${row.kelasNama} ${row.lab} ${row.tanggal} ${row.jamMulai}`.toLowerCase();
    return haystack.includes(sessionSearch.trim().toLowerCase());
  });
  const [fromCache, setFromCache] = useState(false);
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ message: string; ok: boolean } | null>(null);

  useEffect(() => {
    if (authLoading || !user || user.role !== 'praktikan') return;
    return subscribeToEligibleSessions(
      user.uid,
      setSessions,
      (snapshotError) => {
        setError(mapFirebaseError(snapshotError));
        setLoading(false);
      },
      setLoading,
      setFromCache,
      setCancelled,
    );
  }, [authLoading, user]);

  useEffect(() => {
    if (authLoading || !user || user.role !== 'praktikan') return;
    return subscribeToMyIzin(
      user.uid,
      setRequests,
      (snapshotError) => setError(mapFirebaseError(snapshotError)),
    );
  }, [authLoading, user]);

  const submit = async () => {
    if (!user || user.role !== 'praktikan' || submitting) return;
    const alasan = reason.trim();
    const sesi = upcoming.find((item) => item.id === selectedSessionId);
    if (!sesi) {
      setFeedback({ ok: false, message: 'Pilih sesi yang akan diajukan izinnya.' });
      return;
    }
    if (!validReason(alasan)) {
      setFeedback({ ok: false, message: 'Alasan harus berisi 10 sampai 500 karakter.' });
      return;
    }
    if (requests.some((item) => item.id === `${sesi.id}_${user.uid}`)) {
      setFeedback({ ok: false, message: 'Pengajuan izin untuk sesi ini sudah ada.' });
      return;
    }

    setSubmitting(true);
    setFeedback(null);
    try {
      const result = await submitIzin(sesi, user, alasan);
      if (!result.ok) {
        setFeedback(result);
        return;
      }
      setReason('');
      setSelectedSessionId('');
      setFeedback({ ok: true, message: 'Izin berhasil diajukan. Tunggu keputusan Asprak.' });
    } catch (submitError) {
      setFeedback({ ok: false, message: mapFirebaseError(submitError) });
    } finally {
      setSubmitting(false);
    }
  };

  const canView = user?.role === 'praktikan';
  const state = error
    ? <ScreenState title="Data izin tidak tersedia" description={error} tone="danger" />
    : authLoading || (canView && loading)
      ? <ScreenState title="Memuat data izin…" loading />
      : !canView ? <ScreenState title="Akses praktikan diperlukan" /> : null;

  return (
    <FlatList
      contentContainerStyle={surface.page}
      data={state ? [] : focusedId ? requests.filter(item => item.id === focusedId) : requests}
      keyboardShouldPersistTaps="handled"
      keyExtractor={(item) => item.id}
      ListHeaderComponent={(
        <View style={styles.header}>
          {focusedId ? <Action label="Lihat semua izin" onPress={() => setFocusedId(undefined)} /> : null}
          <ScreenHeading title="Izin saya" />
          {fromCache ? <Notice message="Daftar kelas menunggu sinkronisasi." tone="warning" /> : null}
          {state ?? (
            <>
              <View style={[surface.panel, styles.form]}>
                <Text accessibilityRole="header" style={type.heading}>Ajukan izin</Text>
                {!upcoming.length ? (
                  <Text style={type.muted}>Izin dapat diajukan sebelum sesi dibuka. Saat ini belum ada sesi yang tersedia.</Text>
                ) : (
                  <>
                    <Text accessibilityRole="header" style={type.label}>Cari sesi praktikum</Text>
                    <TextInput
                      accessibilityLabel="Cari sesi praktikum"
                      editable={!submitting}
                      onChangeText={setSessionSearch}
                      placeholder="Praktikum, kelas, laboratorium, atau tanggal"
                      placeholderTextColor={color.muted}
                      style={styles.searchInput}
                      value={sessionSearch} />
                    {filteredUpcoming.length ? filteredUpcoming.map(row => (
                      <Action
                        key={row.id}
                        label={`${row.tanggal} ${row.jamMulai} · ${row.praktikum} · ${row.kelasNama}`}
                        variant={selectedSessionId === row.id ? 'primary' : 'secondary'}
                        disabled={submitting}
                        onPress={() => setSelectedSessionId(row.id)} />
                    )) : (
                      <Text style={type.muted}>Tidak ada sesi yang cocok dengan pencarian.</Text>
                    )}
                    <FieldGroup label="Alasan izin" hint="Tulis alasan dalam 10–500 karakter. Teksnya dianalisis otomatis, termasuk oleh layanan AI Google (Gemini), sebagai bahan pertimbangan Asprak. Jangan tulis nomor identitas, data orang lain, atau rincian medis yang tidak perlu.">
                      <Field accessibilityLabel="Alasan izin" editable={!submitting} maxLength={500} multiline onChangeText={setReason} value={reason} />
                      <Text style={[type.mono, styles.counter]}>{reason.trim().length}/500</Text>
                    </FieldGroup>
                    <Action label="Kirim pengajuan" tactile busy={submitting} onPress={() => void submit()} />
                  </>
                )}
                {feedback ? <Notice message={feedback.message} tone={feedback.ok ? 'success' : 'danger'} /> : null}
              </View>
              <Text accessibilityRole="header" style={type.heading}>Pengajuan saya</Text>
            </>
          )}
        </View>
      )}
      ListEmptyComponent={state ? undefined : <ScreenState title="Belum ada pengajuan izin" />}
      renderItem={({ item }) => (
        <View style={[surface.panel, styles.request]}>
          <View style={styles.requestHeading}>
            <Text style={[type.title, styles.requestTitle]}>{item.sesiLabel}</Text>
            <PermitBadge status={item.status} />
          </View>
          <Text style={type.body}>{item.alasan}</Text>
          {cancelled.includes(item.sesiId) ? <Notice message="Sesi ini dibatalkan oleh Asprak." tone="warning" /> : null}
        </View>
      )}
    />
  );
}

const styles = StyleSheet.create({
  header: { gap: space.inset },
  form: { padding: space.inset, gap: space.inset, borderTopColor: color.cobalt, borderTopWidth: 3 },
  searchInput: {
    borderWidth: 1,
    borderColor: color.fieldBorder,
    borderRadius: 8,
    color: color.ink,
    paddingHorizontal: space.md,
    paddingVertical: space.md,
  },
  counter: { alignSelf: 'flex-end' },
  request: { padding: space.inset, gap: space.sm },
  requestHeading: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'flex-start', gap: space.sm },
  requestTitle: { flexGrow: 1, flexShrink: 1, flexBasis: 140, minWidth: 0 },
});
