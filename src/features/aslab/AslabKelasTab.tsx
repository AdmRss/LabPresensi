import { useState } from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';

import { ConfirmSheet } from '@/components/ConfirmSheet';
import { Dropdown } from '@/components/Dropdown';
import { Action, Field, FieldGroup, Notice, ScreenHeading, ScreenState, Stamp } from '@/components/Interface';
import { Sheet } from '@/components/Sheet';
import { space, surface, type } from '@/constants/design';
import { ACADEMIC_CLASSES, type Kelas } from '@/types';
import { manageClass, saveOffering, type Offering } from './aslabService';
import type { AslabData } from './useAslabData';

type ClassForm = { kelasId?: string; nama: string; lokasiId: string };

function OfferingPanel({ course, offering, classes }: { course: string; offering?: Offering; classes: Kelas[] }) {
  const [periode, setPeriode] = useState(offering?.periode ?? '');
  const [mapping, setMapping] = useState(offering?.pemetaanKelas ?? {});
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ text: string; ok: boolean }>();
  const active = offering?.aktif === true;

  async function save(aktif: boolean) {
    if (busy) return;
    setBusy(true);
    setMessage(undefined);
    const result = await saveOffering({ praktikum: course, periode, aktif, pemetaanKelas: mapping });
    setBusy(false);
    setMessage(result.ok
      ? { ok: true, text: 'Penyelenggaraan tersimpan.' }
      : { ok: false, text: result.message });
  }

  return (
    <View style={[surface.panel, styles.card]}>
      <Text accessibilityRole="header" style={type.title}>Penyelenggaraan praktikum</Text>
      <Stamp label={!offering ? 'Belum dibuka' : active ? 'Sedang dibuka' : 'Ditutup'} tone={active ? 'success' : 'warning'} />
      <FieldGroup label="Periode" hint="Contoh: Ganjil 2026/2027">
        <Field accessibilityLabel="Periode" value={periode} maxLength={40} editable={!busy} onChangeText={setPeriode} />
      </FieldGroup>
      <Text style={type.label}>Pemetaan kelas akademik ke kelas praktikum</Text>
      <Text style={type.muted}>Dipakai saat impor peserta. Kelas akademik dan kelas praktikum tidak harus sama.</Text>
      {ACADEMIC_CLASSES.map(academic => (
        <Dropdown key={academic} label={'Kelas akademik ' + academic} disabled={busy}
          value={mapping[academic] ?? ''}
          options={[{ id: '', label: 'Tidak dipetakan' }, ...classes.map(row => ({ id: row.id, label: row.nama }))]}
          onChange={target => setMapping(current => ({ ...current, [academic]: target || undefined }))} />
      ))}
      {message ? <Notice tone={message.ok ? 'success' : 'danger'} message={message.text} /> : null}
      <View style={styles.actions}>
        <Action label={active ? 'Simpan perubahan' : 'Buka penyelenggaraan'} busy={busy} onPress={() => void save(true)} />
        {active ? <Action label="Tutup penyelenggaraan" variant="secondary" disabled={busy}
          onPress={() => void save(false)} /> : null}
      </View>
    </View>
  );
}

export function AslabKelasTab({ data, course, selector }: { data: AslabData; course: string; selector: React.ReactNode }) {
  const [form, setForm] = useState<ClassForm>();
  const [archiving, setArchiving] = useState<Kelas>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');

  const classes = data.classes.filter(row => row.praktikum === course);
  const labs = data.labs.filter(lab => lab.praktikum === course);
  const offering = data.offerings.find(row => row.praktikum === course);
  const labName = (id?: string) => labs.find(lab => lab.id === id)?.nama ?? 'Lab belum ditetapkan';
  const asprakName = (uid: string) => data.asprak.find(row => row.uid === uid)?.nama ?? (uid ? 'Asprak tidak dikenal' : 'Belum ada Asprak');

  function open(row?: Kelas) {
    setError('');
    setSuccess('');
    setForm({ kelasId: row?.id, nama: row?.nama ?? '', lokasiId: row?.lokasiId ?? '' });
  }

  async function save() {
    if (!form || busy) return;
    if (!form.nama.trim()) return setError('Nama kelas wajib diisi.');
    if (!form.lokasiId) return setError('Pilih laboratorium kelas.');
    setBusy(true);
    setError('');
    const result = await manageClass(form.kelasId
      ? { action: 'updateClass', kelasId: form.kelasId, nama: form.nama, lokasiId: form.lokasiId }
      : { action: 'createClass', praktikum: course, nama: form.nama, lokasiId: form.lokasiId });
    setBusy(false);
    if (!result.ok) return setError(result.message);
    setSuccess(form.kelasId ? 'Kelas diperbarui.' : `Kelas ${form.nama.trim()} dibuat.`);
    setForm(undefined);
  }

  async function archive() {
    if (!archiving || busy) return;
    setBusy(true);
    setError('');
    const result = await manageClass({ action: 'archiveClass', kelasId: archiving.id });
    setBusy(false);
    if (!result.ok) return setError(result.message);
    setSuccess(`Kelas ${archiving.nama} diarsipkan. ${result.data.cancelledSessions ?? 0} sesi mendatang dibatalkan.`);
    setArchiving(undefined);
  }

  return (
    <>
      <ScrollView contentContainerStyle={[surface.page, surface.column]} keyboardShouldPersistTaps="handled">
        <ScreenHeading title="Kelas praktikum">{selector}</ScreenHeading>
        {/* key memuat ulang isian bila praktikum atau data tersimpan berganti. */}
        <OfferingPanel key={course + JSON.stringify(offering ?? null)} course={course} offering={offering} classes={classes} />
        <Text accessibilityRole="header" style={type.heading}>Daftar kelas</Text>
        {success ? <Notice tone="success" message={success} /> : null}
        {!offering?.aktif ? <Notice tone="info" message="Buka penyelenggaraan sebelum membuat kelas baru." />
          : !labs.length ? <Notice tone="info" message="Tambahkan laboratorium untuk praktikum ini sebelum membuat kelas." /> : null}
        <Action label="Buat kelas" disabled={!offering?.aktif || !labs.length} onPress={() => open()} />
        {!classes.length ? <ScreenState title="Belum ada kelas praktikum" /> : classes.map(row => (
          <View key={row.id} style={[surface.panel, styles.card]}>
            <Text style={type.title}>{row.nama}</Text>
            <Text style={type.muted}>{labName(row.lokasiId)}</Text>
            <Text style={type.muted}>{asprakName(row.asistenId)}</Text>
            <Stamp label={`${row.pesertaUids.length} peserta`} />
            <View style={styles.actions}>
              <Action label="Ubah" variant="quiet" accessibilityLabel={'Ubah kelas ' + row.nama} onPress={() => open(row)} />
              <Action label="Arsipkan" variant="danger" accessibilityLabel={'Arsipkan kelas ' + row.nama}
                onPress={() => { setError(''); setSuccess(''); setArchiving(row); }} />
            </View>
          </View>
        ))}
      </ScrollView>

      {form ? (
        <Sheet visible title={form.kelasId ? 'Ubah kelas' : 'Buat kelas'} onClose={() => { if (!busy) setForm(undefined); }}
          footer={<>
            <Action label="Batal" variant="secondary" disabled={busy} onPress={() => setForm(undefined)} />
            <Action label="Simpan" busy={busy} onPress={() => void save()} />
          </>}>
          <Text style={type.muted}>{course}</Text>
          <FieldGroup label="Nama kelas">
            <Field accessibilityLabel="Nama kelas" value={form.nama} maxLength={60} editable={!busy}
              onChangeText={nama => setForm({ ...form, nama })} />
          </FieldGroup>
          <Dropdown label="Laboratorium" value={form.lokasiId} disabled={busy}
            options={labs.map(lab => ({ id: lab.id, label: lab.nama }))}
            onChange={lokasiId => setForm({ ...form, lokasiId })} />
          {error ? <Notice message={error} /> : null}
        </Sheet>
      ) : null}

      <ConfirmSheet visible={Boolean(archiving)} destructive pending={busy} error={error}
        title="Arsipkan kelas?"
        message={`${archiving?.nama ?? ''} tidak akan tampil lagi dan sesi mendatangnya dibatalkan. Presensi, izin, dan tagihan yang sudah ada tetap tersimpan.`}
        confirmLabel="Arsipkan"
        onCancel={() => { setArchiving(undefined); setError(''); }}
        onConfirm={() => void archive()} />
    </>
  );
}

const styles = StyleSheet.create({
  card: { padding: space.inset, gap: space.sm },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
});
