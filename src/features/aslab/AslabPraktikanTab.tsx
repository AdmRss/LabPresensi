import { useCallback, useState, type ReactNode } from 'react';
import { FlatList, StyleSheet, Text, View } from 'react-native';

import { ConfirmSheet } from '@/components/ConfirmSheet';
import { Dropdown } from '@/components/Dropdown';
import { Action, Field, Notice, ScreenHeading, ScreenState } from '@/components/Interface';
import { space, surface, type } from '@/constants/design';
import { ACADEMIC_CLASSES, type KelasAkademik } from '@/types';
import { commitEnrollment, removePraktikanKelas, saveOffering } from './aslabService';
import { BulkImportSheet } from './BulkImportSheet';
import { AddStudentSheet, SelectStudentsSheet } from './EnrollSheets';
import {
  evaluateEnrollment, PRAKTIKAN_COLUMNS, PRAKTIKAN_TEMPLATE, type Draft, type EnrollData, type Evaluated,
} from './importRows';
import { filterStudents } from './studentFilter';
import type { AslabData } from './useAslabData';

type Open = 'single' | 'select' | 'import';
type Mapping = Partial<Record<KelasAkademik, string>>;

function EnrollmentImport({ data, course, onClose }: { data: AslabData; course: string; onClose: () => void }) {
  const offering = data.offerings.find(row => row.praktikum === course);
  const classes = data.classes.filter(row => row.praktikum === course);
  const [mapping, setMapping] = useState<Mapping>(offering?.pemetaanKelas ?? {});
  const [updateAcademic, setUpdateAcademic] = useState(false);
  const [note, setNote] = useState<{ ok: boolean; text: string }>();

  const evaluate = useCallback((drafts: Draft[]) => evaluateEnrollment(drafts, {
    students: data.praktikan,
    staffNims: new Set(data.asprak.flatMap(row => row.nim ? [row.nim] : [])),
    classes: data.classes.filter(row => row.praktikum === course),
    mapping,
  }), [data, course, mapping]);

  const academicChanges = (rows: Evaluated<EnrollData>[]) => rows.filter(row => row.data
    && (row.status === 'siap' || row.status === 'sudah') && row.data.academic.from !== row.data.academic.to);

  function summarize(ready: Evaluated<EnrollData>[]) {
    const perTarget = new Map<string, number>();
    for (const row of ready) {
      if (row.status !== 'siap' || !row.data) continue;
      const label = `Kelas akademik ${row.data.academic.to} → ${row.data.kelasNama}`;
      perTarget.set(label, (perTarget.get(label) ?? 0) + 1);
    }
    const changes = academicChanges(ready);
    return [
      ...[...perTarget].map(([label, count]) => `${label}: ${count} mahasiswa`),
      updateAcademic
        ? `Kelas akademik pada akun akan diubah untuk ${changes.length} mahasiswa.`
        : `Kelas akademik pada akun tidak diubah (${changes.length} berbeda dengan file).`,
      ...(updateAcademic ? changes.map(row =>
        `${row.data!.nama}: ${row.data!.academic.from ?? 'belum ada'} → ${row.data!.academic.to}`) : []),
    ];
  }

  async function keepMapping() {
    const result = await saveOffering({ praktikum: course, periode: offering?.periode ?? '',
      aktif: offering?.aktif === true, pemetaanKelas: mapping });
    setNote(result.ok ? { ok: true, text: 'Pemetaan tersimpan untuk impor berikutnya.' } : { ok: false, text: result.message });
  }

  return (
    <BulkImportSheet<EnrollData>
      title="Impor peserta dari CSV"
      columns={PRAKTIKAN_COLUMNS}
      template={{ name: 'template-peserta.csv', content: PRAKTIKAN_TEMPLATE }}
      evaluate={evaluate}
      commit={rows => commitEnrollment(rows, updateAcademic)}
      describeRow={draft => `${draft.values.nim || '(tanpa NIM)'} ${draft.values.nama ?? ''}`.trim()}
      extraFields={[{ key: 'target', label: 'Kelas praktikum tujuan', options: classes.map(row => ({ id: row.id, label: row.nama })) }]}
      summarize={summarize}
      alsoCommits={rows => updateAcademic && academicChanges(rows).length > 0}
      onClose={onClose}
      setup={<View style={[surface.panel, styles.card]}>
        <Text style={type.title}>Tinjau pemetaan kelas</Text>
        <Text style={type.muted}>Kelas akademik pada file diarahkan ke kelas praktikum berikut.</Text>
        {ACADEMIC_CLASSES.map(academic => (
          <Dropdown key={academic} label={'Kelas akademik ' + academic} value={mapping[academic] ?? ''}
            options={[{ id: '', label: 'Tidak dipetakan' }, ...classes.map(row => ({ id: row.id, label: row.nama }))]}
            onChange={target => { setNote(undefined); setMapping(current => ({ ...current, [academic]: target || undefined })); }} />
        ))}
        <Action label="Simpan pemetaan" variant="quiet" disabled={!offering?.periode} onPress={() => void keepMapping()} />
        {note ? <Notice tone={note.ok ? 'success' : 'danger'} message={note.text} /> : null}
        <Action variant={updateAcademic ? 'primary' : 'secondary'}
          accessibilityRole="switch" accessibilityState={{ checked: updateAcademic }}
          label={updateAcademic ? '☑ Perbarui kelas akademik sesuai file' : '☐ Perbarui kelas akademik sesuai file'}
          onPress={() => setUpdateAcademic(value => !value)} />
      </View>}
    />
  );
}

export function AslabPraktikanTab({ data, course, selector }: { data: AslabData; course: string; selector: ReactNode }) {
  const [open, setOpen] = useState<Open>();
  const [search, setSearch] = useState('');
  const [kelasId, setKelasId] = useState('');
  const classes = data.classes.filter(row => row.praktikum === course);
  const scope = kelasId ? classes.filter(row => row.id === kelasId) : classes;
  const enrolled = filterStudents(data.praktikan, scope, { search, enrollment: 'sudah' });
  const classOf = (uid: string) => classes.find(row => row.pesertaUids.includes(uid));
  const common = { course, classes, students: data.praktikan, onClose: () => setOpen(undefined) };
  const [leaving, setLeaving] = useState<{ uid: string; nama: string; kelasId: string; kelasNama: string }>();
  const [removing, setRemoving] = useState(false);
  const [removeError, setRemoveError] = useState('');
  const [removed, setRemoved] = useState('');

  async function remove() {
    if (!leaving || removing) return;
    setRemoving(true);
    setRemoveError('');
    const result = await removePraktikanKelas(leaving.kelasId, leaving.uid);
    setRemoving(false);
    if (!result.ok) return setRemoveError(result.message);
    setRemoved(`${leaving.nama} dikeluarkan dari ${leaving.kelasNama}.`);
    setLeaving(undefined);
  }

  return (
    <>
      <FlatList
        data={enrolled}
        keyExtractor={row => row.uid}
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={[surface.page, surface.column, surface.groupedList]}
        ListHeaderComponent={<View style={styles.header}>
          <ScreenHeading title="Peserta praktikum">{selector}</ScreenHeading>
          {!classes.length ? <Notice tone="info" message="Buat kelas praktikum pada menu Kelas sebelum menambahkan peserta." /> : null}
          <Action label="Tambah satu praktikan" disabled={!classes.length} onPress={() => setOpen('single')} />
          <Action label="Pilih dari daftar mahasiswa" variant="secondary" disabled={!classes.length} onPress={() => setOpen('select')} />
          <Action label="Impor dari CSV" variant="secondary" disabled={!classes.length} onPress={() => setOpen('import')} />
          <Text accessibilityRole="header" style={type.heading}>Sudah terdaftar</Text>
          <Dropdown label="Tampilkan kelas" value={kelasId}
            options={[{ id: '', label: 'Semua kelas' }, ...classes.map(row => ({ id: row.id, label: row.nama }))]}
            onChange={setKelasId} />
          <Field accessibilityLabel="Cari peserta" placeholder="Cari nama atau NIM" autoCapitalize="none" value={search} onChangeText={setSearch} />
          <Text style={type.muted}>{enrolled.length} peserta tampil</Text>
          {removed ? <Notice tone="success" message={removed} /> : null}
        </View>}
        ListEmptyComponent={<ScreenState title={search ? 'Tidak ada peserta yang cocok' : 'Belum ada peserta'} />}
        renderItem={({ item }) => {
          const current = classOf(item.uid);
          return <View style={[surface.panel, styles.row]}>
            <Text style={type.title}>{item.nama}</Text>
            <Text style={type.muted}>NIM {item.nim ?? '—'} · Kelas akademik {item.kelasAkademik ?? 'belum ada'}</Text>
            <Text style={type.body}>{current?.nama}</Text>
            {current ? <Action label="Keluarkan dari kelas" variant="quiet"
              accessibilityLabel={`Keluarkan ${item.nama} dari ${current.nama}`}
              onPress={() => { setRemoved(''); setRemoveError('');
                setLeaving({ uid: item.uid, nama: item.nama, kelasId: current.id, kelasNama: current.nama }); }} /> : null}
          </View>;
        }}
      />
      <ConfirmSheet visible={Boolean(leaving)} title="Keluarkan dari kelas?" destructive pending={removing}
        error={removeError} confirmLabel="Keluarkan"
        message={leaving ? `${leaving.nama} tidak lagi melihat jadwal mendatang ${leaving.kelasNama}. `
          + 'Akun, presensi, izin, dan tagihan lama tetap tersimpan.' : ''}
        onCancel={() => setLeaving(undefined)} onConfirm={() => void remove()} />
      {open === 'single' ? <AddStudentSheet {...common} /> : null}
      {open === 'select' ? <SelectStudentsSheet {...common} /> : null}
      {open === 'import' ? <EnrollmentImport data={data} course={course} onClose={() => setOpen(undefined)} /> : null}
    </>
  );
}

const styles = StyleSheet.create({
  header: { gap: space.sm, paddingBottom: space.md },
  card: { padding: space.md, gap: space.sm },
  row: { padding: space.md, gap: space.xs, marginBottom: space.sm },
});
