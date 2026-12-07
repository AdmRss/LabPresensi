import { useCallback, useState, type ReactNode } from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';

import { ConfirmSheet } from '@/components/ConfirmSheet';
import { Dropdown } from '@/components/Dropdown';
import { Action, Field, FieldGroup, Notice, ScreenHeading, ScreenState, Stamp } from '@/components/Interface';
import { Sheet } from '@/components/Sheet';
import { space, surface, type } from '@/constants/design';
import { commitLabs, manageClass, saveLab, type LabRecord } from './aslabService';
import { BulkImportSheet } from './BulkImportSheet';
import { evaluateLabs, LAB_COLUMNS, LAB_COORDINATE, labGaps, labTemplate, readLab, type Draft, type LabData } from './importRows';
import type { AslabData } from './useAslabData';

type Form = { id?: string; values: Record<string, string> };

const NUMBERS = [
  { key: 'radiusMeters', label: 'Radius presensi (meter)', hint: 'Presensi hanya diterima di dalam radius ini.' },
  { key: 'gracePeriodMinutes', label: 'Toleransi keterlambatan (menit)', hint: 'Dihitung sejak sesi dibuka.' },
] as const;

const toForm = (lab: LabRecord | undefined, course: string): Form => ({
  id: lab?.id,
  values: {
    nama: lab?.nama ?? '',
    praktikum: lab?.praktikum ?? course,
    radiusMeters: lab?.radiusMeters?.toString() ?? '',
    gracePeriodMinutes: lab?.gracePeriodMinutes?.toString() ?? '',
  },
});

export function AslabLabTab({ data, course, selector }: { data: AslabData; course: string; selector: ReactNode }) {
  const [form, setForm] = useState<Form>();
  const [archiving, setArchiving] = useState<LabRecord>();
  const [importing, setImporting] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const labs = data.labs.filter(lab => lab.praktikum === course);

  const evaluate = useCallback((drafts: Draft[]) => evaluateLabs(drafts, {
    courses: data.courses, existingNames: data.labs.map(lab => lab.nama),
  }), [data]);

  function open(lab?: LabRecord) {
    setError('');
    setSuccess('');
    setForm(toForm(lab, course));
  }

  async function save() {
    if (!form || busy) return;
    const { data: lab, errors } = readLab(form.values, data.courses);
    if (!lab) return setError(errors.join(' '));
    if (data.labs.some(row => row.id !== form.id && row.nama.trim().toLowerCase() === lab.nama.toLowerCase())) {
      return setError('Nama laboratorium sudah terdaftar.');
    }
    setBusy(true);
    setError('');
    const result = await saveLab(form.id, lab);
    setBusy(false);
    if (!result.ok) return setError(result.message);
    const gaps = labGaps(lab);
    setSuccess(`Laboratorium disimpan.${gaps.length ? ` Lengkapi ${gaps.join(', ')} sebelum dipakai presensi.` : ''}`);
    setForm(undefined);
  }

  async function archive() {
    if (!archiving || busy) return;
    setBusy(true);
    setError('');
    const result = await manageClass({ action: 'archiveLab', lokasiId: archiving.id });
    setBusy(false);
    if (!result.ok) return setError(result.message);
    setSuccess(`${archiving.nama} diarsipkan.`);
    setArchiving(undefined);
  }

  const set = (key: string, value: string) => setForm(current => current && { ...current, values: { ...current.values, [key]: value } });

  return (
    <>
      <ScrollView contentContainerStyle={[surface.page, surface.column]}>
        <ScreenHeading title="Laboratorium">{selector}</ScreenHeading>
        <Action label="Tambah satu lab" onPress={() => open()} />
        <Action label="Impor lab dari CSV" variant="secondary" onPress={() => { setSuccess(''); setImporting(true); }} />
        {success ? <Notice tone="success" message={success} /> : null}
        {!labs.length ? <ScreenState title="Belum ada laboratorium" description="Tambahkan satu per satu atau lewat CSV." />
          : labs.map(lab => {
            const gaps = labGaps({ ...lab, praktikum: course });
            return (
              <View key={lab.id} style={[surface.panel, styles.card]}>
                <Text style={type.title}>{lab.nama}</Text>
                <Text style={type.muted}>
                  Koordinat: {lab.latitude === undefined ? 'belum diisi' : `${lab.latitude}, ${lab.longitude}`}
                </Text>
                <Text style={type.muted}>
                  Radius: {lab.radiusMeters ? `${lab.radiusMeters} m` : 'belum diisi'} · Toleransi:{' '}
                  {lab.gracePeriodMinutes ? `${lab.gracePeriodMinutes} menit` : 'belum diisi'}
                </Text>
                <Stamp label={gaps.length ? 'Belum lengkap' : 'Siap dipakai'} tone={gaps.length ? 'warning' : 'success'} />
                <View style={styles.actions}>
                  <Action label="Ubah" variant="quiet" accessibilityLabel={'Ubah ' + lab.nama} onPress={() => open(lab)} />
                  <Action label="Arsipkan" variant="danger" accessibilityLabel={'Arsipkan ' + lab.nama}
                    onPress={() => { setError(''); setSuccess(''); setArchiving(lab); }} />
                </View>
              </View>
            );
          })}
      </ScrollView>

      {form ? (
        <Sheet visible title={form.id ? 'Ubah laboratorium' : 'Tambah laboratorium'}
          onClose={() => { if (!busy) setForm(undefined); }}
          footer={<>
            <Action label="Batal" variant="secondary" disabled={busy} onPress={() => setForm(undefined)} />
            <Action label="Simpan" busy={busy} onPress={() => void save()} />
          </>}>
          <FieldGroup label="Nama laboratorium">
            <Field accessibilityLabel="Nama laboratorium" value={form.values.nama} editable={!busy}
              onChangeText={value => set('nama', value)} />
          </FieldGroup>
          {form.id ? <Text style={type.muted}>Praktikum: {form.values.praktikum}</Text> : (
            <Dropdown label="Praktikum" value={form.values.praktikum} disabled={busy}
              options={data.courses.map(item => ({ id: item, label: item }))} onChange={value => set('praktikum', value)} />
          )}
          <Text style={type.muted}>
            Koordinat (tetap): {LAB_COORDINATE.latitude}, {LAB_COORDINATE.longitude}
          </Text>
          {NUMBERS.map(field => (
            <FieldGroup key={field.key} label={field.label} hint={field.hint}>
              <Field accessibilityLabel={field.label} value={form.values[field.key]} editable={!busy} autoCapitalize="none"
                keyboardType="numeric"
                onChangeText={value => set(field.key, value)} />
            </FieldGroup>
          ))}
          {error ? <Notice message={error} /> : null}
        </Sheet>
      ) : null}

      {importing ? (
        <BulkImportSheet<LabData>
          title="Impor laboratorium"
          columns={LAB_COLUMNS}
          template={{ name: 'template-lab.csv', content: labTemplate(course) }}
          evaluate={evaluate}
          commit={commitLabs}
          describeRow={draft => draft.values.nama || '(tanpa nama)'}
          onClose={() => setImporting(false)}
        />
      ) : null}

      <ConfirmSheet visible={Boolean(archiving)} destructive pending={busy} error={error}
        title="Arsipkan laboratorium?"
        message={`${archiving?.nama ?? ''} tidak dapat dipakai untuk kelas atau sesi baru. Riwayat tetap tersimpan.`}
        confirmLabel="Arsipkan"
        onCancel={() => { setArchiving(undefined); setError(''); }}
        onConfirm={() => void archive()} />
    </>
  );
}

const styles = StyleSheet.create({
  card: { padding: space.md, gap: space.xs },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
});
