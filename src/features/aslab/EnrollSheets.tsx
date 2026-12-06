import { useState } from 'react';
import { FlatList, Pressable, StyleSheet, Text, View } from 'react-native';

import { Dropdown } from '@/components/Dropdown';
import { Action, Field, Notice, ScreenState, Stamp } from '@/components/Interface';
import { Sheet } from '@/components/Sheet';
import { color, space, surface, touch, type } from '@/constants/design';
import { ACADEMIC_CLASSES, type AppUser, type Kelas } from '@/types';
import { enrollStudents, setAcademicClasses } from './aslabService';
import { filterStudents, type AcademicFilter, type EnrollmentFilter } from './studentFilter';

type Common = { course: string; classes: Kelas[]; students: AppUser[]; onClose: () => void };

const describe = (student: AppUser) =>
  `NIM ${student.nim ?? '—'} · Kelas akademik ${student.kelasAkademik ?? 'belum ada'}`;
const classOf = (classes: Kelas[], uid: string) => classes.find(row => row.pesertaUids.includes(uid));

/** Menambah satu praktikan terdaftar: pilih kelas, cari NIM atau nama, periksa, lalu konfirmasi. */
export function AddStudentSheet({ course, classes, students, onClose }: Common) {
  const [kelasId, setKelasId] = useState(classes.length === 1 ? classes[0].id : '');
  const [term, setTerm] = useState('');
  const [picked, setPicked] = useState<AppUser>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');

  const target = classes.find(row => row.id === kelasId);
  const query = term.trim();
  const matches = query.length >= 2 ? filterStudents(students, classes, { search: query }).slice(0, 8) : [];
  const current = picked ? classOf(classes, picked.uid) : undefined;

  async function confirm() {
    if (!picked || !target || busy) return;
    setBusy(true);
    setError('');
    const result = await enrollStudents([{ praktikanUid: picked.uid, kelasId: target.id }]);
    setBusy(false);
    if (!result.ok) return setError(result.message);
    const row = result.data[0];
    if (row.status !== 'added') return setError(row.message);
    setSuccess(`${picked.nama} ditambahkan ke ${target.nama}. Jadwalnya sudah tampil pada akun mahasiswa.`);
    setPicked(undefined);
    setTerm('');
  }

  const close = () => { if (!busy) onClose(); };

  return (
    <Sheet visible title="Tambah satu praktikan" onClose={close}
      footer={picked ? <>
        <Action label="Ganti mahasiswa" variant="secondary" disabled={busy} onPress={() => { setPicked(undefined); setError(''); }} />
        <Action label="Konfirmasi tambah" busy={busy} disabled={!target || Boolean(current)} onPress={() => void confirm()} />
      </> : <Action label="Tutup" variant="secondary" onPress={close} />}>
      <Text style={type.muted}>{course}</Text>
      <Dropdown label="Kelas praktikum tujuan" value={kelasId} disabled={busy}
        options={classes.map(row => ({ id: row.id, label: row.nama }))} onChange={setKelasId} />
      {picked ? (
        <View style={[surface.panel, styles.card]}>
          <Text style={type.title}>{picked.nama}</Text>
          <Text style={type.muted}>{describe(picked)}</Text>
          <Text style={type.muted}>{picked.email}</Text>
          {current ? <Notice tone="warning" message={current.id === kelasId
            ? 'Praktikan sudah terdaftar di kelas ini.'
            : `Praktikan sudah terdaftar di kelas ${current.nama}. Gunakan menu Pindah.`} />
            : <Text style={type.body}>{target ? `Akan ditambahkan ke ${target.nama}.` : 'Pilih kelas tujuan.'}</Text>}
        </View>
      ) : <>
        <Field accessibilityLabel="Cari NIM atau nama" placeholder="Cari NIM atau nama" autoCapitalize="none"
          autoCorrect={false} value={term} onChangeText={value => { setTerm(value); setSuccess(''); setError(''); }} />
        {query.length >= 2 && !matches.length ? <Notice tone="warning"
          message="Tidak ditemukan akun praktikan terdaftar. Mahasiswa harus mendaftar sendiri terlebih dahulu; menu ini tidak membuat akun." /> : null}
        {matches.map(student => {
          const enrolled = classOf(classes, student.uid);
          return (
            <Pressable key={student.uid} accessibilityRole="button" accessibilityLabel={`Pilih ${student.nama}, ${student.nim ?? ''}`}
              onPress={() => { setPicked(student); setError(''); }} style={[surface.panel, styles.card]}>
              <Text style={type.title}>{student.nama}</Text>
              <Text style={type.muted}>{describe(student)}</Text>
              {enrolled ? <Stamp label={'Sudah di ' + enrolled.nama} tone="info" /> : null}
            </Pressable>
          );
        })}
      </>}
      {success ? <Notice tone="success" message={success} /> : null}
      {error ? <Notice message={error} /> : null}
    </Sheet>
  );
}

const ACADEMIC_FILTERS: { id: AcademicFilter; label: string }[] = [
  { id: 'semua', label: 'Semua kelas akademik' },
  ...ACADEMIC_CLASSES.map(value => ({ id: value as AcademicFilter, label: 'Kelas akademik ' + value })),
  { id: 'kosong', label: 'Tanpa kelas akademik' },
];
const ENROLLMENT_FILTERS: { id: EnrollmentFilter; label: string }[] = [
  { id: 'semua', label: 'Semua mahasiswa' },
  { id: 'belum', label: 'Belum di praktikum ini' },
  { id: 'sudah', label: 'Sudah di praktikum ini' },
];

type Pending = 'enroll' | 'academic';

/** Memilih banyak mahasiswa dari data Firebase. "Pilih semua" hanya berlaku pada hasil saringan aktif. */
export function SelectStudentsSheet({ course, classes, students, onClose }: Common) {
  const [search, setSearch] = useState('');
  const [academic, setAcademic] = useState<AcademicFilter>('semua');
  const [enrollment, setEnrollment] = useState<EnrollmentFilter>('belum');
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  const [pending, setPending] = useState<Pending>();
  const [kelasId, setKelasId] = useState('');
  const [newAcademic, setNewAcademic] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [results, setResults] = useState<string[]>();

  const shown = filterStudents(students, classes, { search, academic, enrollment });
  const chosen = students.filter(student => selected.has(student.uid));
  const hidden = chosen.filter(student => !shown.some(row => row.uid === student.uid)).length;
  const addable = chosen.filter(student => !classOf(classes, student.uid));
  const target = classes.find(row => row.id === kelasId);

  const toggle = (uid: string) => setSelected(current => {
    const next = new Set(current);
    if (!next.delete(uid)) next.add(uid);
    return next;
  });
  const selectShown = () => setSelected(current => new Set([...current, ...shown.map(row => row.uid)]));

  async function confirm() {
    if (busy) return;
    setBusy(true);
    setError('');
    if (pending === 'enroll' && target) {
      const response = await enrollStudents(addable.map(student => ({ praktikanUid: student.uid, kelasId: target.id })));
      setBusy(false);
      if (!response.ok) return setError(response.message);
      const added = response.data.filter(row => row.status === 'added').length;
      setResults([`${added} praktikan ditambahkan ke ${target.nama}.`,
        ...response.data.filter(row => row.status !== 'added').map(row =>
          `${students.find(student => student.uid === row.praktikanUid)?.nama ?? 'Mahasiswa'}: ${row.message}`)]);
    } else if (pending === 'academic' && newAcademic) {
      const response = await setAcademicClasses(
        chosen.map(student => ({ praktikanUid: student.uid, kelasAkademik: newAcademic })), true);
      setBusy(false);
      if (!response.ok) return setError(response.message);
      const updated = response.data.filter(row => row.status === 'updated').length;
      setResults([`Kelas akademik ${newAcademic} disimpan untuk ${updated} mahasiswa.`,
        `${response.data.length - updated} data tidak berubah.`]);
    } else {
      setBusy(false);
      return;
    }
    setSelected(new Set());
    setPending(undefined);
  }

  const close = () => { if (!busy) onClose(); };

  if (results) {
    return (
      <Sheet visible title="Hasil" onClose={close} footer={<>
        <Action label="Pilih lagi" variant="secondary" onPress={() => setResults(undefined)} />
        <Action label="Selesai" onPress={close} />
      </>}>
        {results.map((line, index) => <Text key={index} style={index ? type.muted : type.title}>{line}</Text>)}
      </Sheet>
    );
  }

  if (pending) {
    const enrolling = pending === 'enroll';
    const list = enrolling ? addable : chosen;
    return (
      <Sheet visible title={enrolling ? 'Konfirmasi penambahan' : 'Tetapkan kelas akademik'}
        onClose={() => { if (!busy) setPending(undefined); }}
        footer={<>
          <Action label="Kembali" variant="secondary" disabled={busy} onPress={() => { setPending(undefined); setError(''); }} />
          <Action label="Konfirmasi" busy={busy} disabled={enrolling ? !target || !list.length : !newAcademic}
            onPress={() => void confirm()} />
        </>}>
        {enrolling
          ? <Dropdown label="Kelas praktikum tujuan" value={kelasId} disabled={busy}
            options={classes.map(row => ({ id: row.id, label: row.nama }))} onChange={setKelasId} />
          : <Dropdown label="Kelas akademik baru" value={newAcademic} disabled={busy}
            options={ACADEMIC_CLASSES.map(value => ({ id: value, label: value }))} onChange={setNewAcademic} />}
        <Text style={type.title}>{list.length} mahasiswa {enrolling ? 'akan ditambahkan' : 'akan diperbarui'}</Text>
        {enrolling && chosen.length !== list.length ? <Notice tone="warning"
          message={`${chosen.length - list.length} pilihan dilewati karena sudah terdaftar pada ${course}.`} /> : null}
        {list.map(student => <Text key={student.uid} style={type.body}>
          {student.nama} · {student.nim ?? '—'}{enrolling ? '' : ` · sekarang ${student.kelasAkademik ?? 'belum ada'}`}
        </Text>)}
        {error ? <Notice message={error} /> : null}
      </Sheet>
    );
  }

  return (
    <Sheet list visible title="Pilih mahasiswa" onClose={close}
      footer={<>
        <Action label="Tutup" variant="quiet" onPress={close} />
        <Action label="Kelas akademik" variant="secondary" disabled={!chosen.length}
          onPress={() => { setError(''); setPending('academic'); }} />
        <Action label={`Tambahkan (${addable.length})`} disabled={!addable.length}
          onPress={() => { setError(''); setPending('enroll'); }} />
      </>}>
      <FlatList
        data={shown}
        keyExtractor={row => row.uid}
        keyboardShouldPersistTaps="handled"
        initialNumToRender={12}
        windowSize={9}
        ListHeaderComponent={<View style={styles.filters}>
          <Field accessibilityLabel="Cari mahasiswa" placeholder="Cari nama atau NIM" autoCapitalize="none"
            autoCorrect={false} value={search} onChangeText={setSearch} />
          <Dropdown label="Kelas akademik" value={academic} options={ACADEMIC_FILTERS}
            onChange={value => setAcademic(value as AcademicFilter)} />
          <Dropdown label="Status di praktikum" value={enrollment} options={ENROLLMENT_FILTERS}
            onChange={value => setEnrollment(value as EnrollmentFilter)} />
          <Text style={type.label}>
            {chosen.length} terpilih{hidden ? ` (${hidden} di luar saringan aktif)` : ''} · {shown.length} tampil
          </Text>
          <View style={styles.actions}>
            <Action label={`Pilih semua hasil saringan (${shown.length})`} variant="secondary" disabled={!shown.length}
              onPress={selectShown} />
            <Action label="Kosongkan pilihan" variant="quiet" disabled={!chosen.length} onPress={() => setSelected(new Set())} />
          </View>
        </View>}
        ListEmptyComponent={<ScreenState title="Tidak ada mahasiswa yang cocok" />}
        renderItem={({ item }) => {
          const checked = selected.has(item.uid);
          const enrolled = classOf(classes, item.uid);
          return (
            <Pressable accessibilityRole="checkbox" accessibilityState={{ checked }} accessibilityLabel={`${item.nama}, ${describe(item)}`}
              onPress={() => toggle(item.uid)} style={[styles.student, checked && styles.checked]}>
              <Text aria-hidden style={styles.box}>{checked ? '☑' : '☐'}</Text>
              <View style={styles.identity}>
                <Text style={type.body}>{item.nama}</Text>
                <Text style={type.muted}>{describe(item)}{enrolled ? ' · ' + enrolled.nama : ''}</Text>
              </View>
            </Pressable>
          );
        }}
      />
    </Sheet>
  );
}

const styles = StyleSheet.create({
  card: { padding: space.md, gap: space.xs },
  filters: { gap: space.sm, paddingBottom: space.sm },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: space.xs },
  student: { minHeight: touch, flexDirection: 'row', alignItems: 'center', gap: space.md, paddingVertical: space.sm, paddingHorizontal: space.xs, borderBottomWidth: 1, borderBottomColor: color.line },
  checked: { backgroundColor: color.blueWash },
  box: { color: color.cobalt, fontSize: 22 },
  identity: { flex: 1, minWidth: 0 },
});
