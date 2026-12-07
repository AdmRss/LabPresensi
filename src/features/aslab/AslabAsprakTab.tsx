import { useCallback, useState, type ReactNode } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';

import { Dropdown } from '@/components/Dropdown';
import { Action, Field, Notice, ScreenHeading, ScreenState, Stamp } from '@/components/Interface';
import { Sheet } from '@/components/Sheet';
import { space, surface, type } from '@/constants/design';
import type { AppUser } from '@/types';
import { assignAsprakToKelas, commitAssignments, describeOutcome } from './aslabService';
import { BulkImportSheet } from './BulkImportSheet';
import { toCsv } from './csv';
import { ASPRAK_COLUMNS, ASPRAK_TEMPLATE, evaluateAssignments, type AssignData, type Draft } from './importRows';
import type { AslabData } from './useAslabData';

function AssignSheet({ data, course, initialKelasId, onClose, onSaved }: {
  data: AslabData; course: string; initialKelasId: string; onClose: () => void; onSaved: (message: string) => void;
}) {
  const classes = data.classes.filter(row => row.praktikum === course);
  const labs = data.labs.filter(lab => lab.praktikum === course);
  const [kelasId, setKelasId] = useState(initialKelasId);
  const [lokasiId, setLokasiId] = useState('');
  const [term, setTerm] = useState('');
  const [picked, setPicked] = useState<AppUser>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const target = classes.find(row => row.id === kelasId);
  const current = data.asprak.find(row => row.uid === target?.asistenId);
  const chosenLab = lokasiId || target?.lokasiId || '';
  const labChanged = Boolean(target && chosenLab && chosenLab !== target.lokasiId);
  const same = Boolean(picked && target?.asistenId === picked.uid && !labChanged);
  const query = term.trim().toLowerCase();
  const matches = data.asprak.filter(row => !query || row.nama.toLowerCase().includes(query)
    || row.email.toLowerCase().includes(query) || (row.nim ?? '').includes(query)).slice(0, 8);

  async function confirm() {
    if (!picked || !target || busy) return;
    setBusy(true);
    setError('');
    const result = await assignAsprakToKelas(target.id, picked.uid, labChanged ? chosenLab : undefined);
    setBusy(false);
    if (!result.ok) return setError(result.message);
    onSaved(`${picked.nama} ditugaskan ke ${target.nama}. ${describeOutcome(result.data)}`.trim());
    onClose();
  }

  const close = () => { if (!busy) onClose(); };

  return (
    <Sheet visible title="Tugaskan Asprak" onClose={close}
      footer={<>
        <Action label="Batal" variant="secondary" disabled={busy} onPress={close} />
        <Action label="Konfirmasi tugas" busy={busy} disabled={!picked || !target || !chosenLab || same}
          onPress={() => void confirm()} />
      </>}>
      <Text style={type.muted}>{course}</Text>
      <Dropdown label="Kelas praktikum" value={kelasId} disabled={busy}
        options={classes.map(row => ({ id: row.id, label: row.nama }))}
        onChange={value => { setKelasId(value); setLokasiId(''); }} />
      <Dropdown label="Laboratorium penugasan" value={chosenLab} disabled={busy || !target}
        options={labs.map(lab => ({ id: lab.id, label: lab.nama }))} onChange={setLokasiId} />
      {picked ? (
        <View style={[surface.panel, styles.card]}>
          <Text style={type.title}>{picked.nama}</Text>
          <Text style={type.muted}>{picked.email}</Text>
          <Action label="Ganti pilihan" variant="quiet" disabled={busy} onPress={() => setPicked(undefined)} />
        </View>
      ) : <>
        <Field accessibilityLabel="Cari akun Asprak" placeholder="Cari nama, email, atau NIM" autoCapitalize="none"
          autoCorrect={false} value={term} onChangeText={setTerm} />
        {!matches.length ? <Notice tone="warning"
          message="Akun Asprak tidak ditemukan. Akun Asprak dibuat lewat provisioning, bukan dari menu ini." /> : null}
        {matches.map(person => (
          <Pressable key={person.uid} accessibilityRole="button" accessibilityLabel={'Pilih ' + person.nama}
            onPress={() => setPicked(person)} style={[surface.panel, styles.card]}>
            <Text style={type.title}>{person.nama}</Text>
            <Text style={type.muted}>{person.email}</Text>
          </Pressable>
        ))}
      </>}
      {same ? <Notice tone="info" message="Asprak ini sudah ditugaskan pada kelas dan lab tersebut." /> : null}
      {picked && current && current.uid !== picked.uid ? <Notice tone="warning"
        message={`${current.nama} akan digantikan. Rekap sesi selesai tetap miliknya; sesi mendatang diserahterimakan.`} /> : null}
      {labChanged ? <Notice tone="info" message="Lab bawaan kelas ikut diperbarui. Jadwal sesi yang sudah dibuat tidak diubah." /> : null}
      {error ? <Notice message={error} /> : null}
    </Sheet>
  );
}

function AssignmentImport({ data, course, onClose }: { data: AslabData; course: string; onClose: () => void }) {
  const classes = data.classes.filter(row => row.praktikum === course);
  const labs = data.labs.filter(lab => lab.praktikum === course);
  const evaluate = useCallback((drafts: Draft[]) => evaluateAssignments(drafts, {
    asprak: data.asprak,
    praktikanEmails: new Set(data.praktikan.map(row => row.email.toLowerCase())),
    classes: data.classes.filter(row => row.praktikum === course),
    labs: data.labs.filter(lab => lab.praktikum === course),
  }), [data, course]);
  // Template memakai nama kelas dan lab yang benar-benar ada agar mudah diisi.
  const sample = classes.length
    ? toCsv([['email', 'kelas', 'lab'], ...classes.map(row => [
      data.asprak.find(person => person.uid === row.asistenId)?.email ?? 'asprak@kampus.ac.id',
      row.nama, labs.find(lab => lab.id === row.lokasiId)?.nama ?? ''])])
    : ASPRAK_TEMPLATE;

  return (
    <BulkImportSheet<AssignData>
      title="Impor penugasan Asprak"
      columns={ASPRAK_COLUMNS}
      template={{ name: 'template-asprak.csv', content: sample }}
      evaluate={evaluate}
      commit={commitAssignments}
      describeRow={draft => `${draft.values.email || '(tanpa email)'} → ${draft.values.kelas || '(tanpa kelas)'}`}
      onClose={onClose}
    />
  );
}

export function AslabAsprakTab({ data, course, selector }: { data: AslabData; course: string; selector: ReactNode }) {
  const [assigning, setAssigning] = useState<string>();
  const [importing, setImporting] = useState(false);
  const [success, setSuccess] = useState('');
  const classes = data.classes.filter(row => row.praktikum === course);
  const labName = (id?: string) => data.labs.find(lab => lab.id === id)?.nama ?? 'Lab belum ditetapkan';

  return (
    <>
      <ScrollView contentContainerStyle={[surface.page, surface.column]}>
        <ScreenHeading title="Penugasan Asprak">{selector}</ScreenHeading>
        {!classes.length ? <Notice tone="info" message="Buat kelas praktikum pada menu Kelas sebelum menugaskan Asprak." /> : null}
        <Action label="Tugaskan satu Asprak" disabled={!classes.length}
          onPress={() => { setSuccess(''); setAssigning(''); }} />
        <Action label="Impor penugasan dari CSV" variant="secondary" disabled={!classes.length}
          onPress={() => { setSuccess(''); setImporting(true); }} />
        {success ? <Notice tone="success" message={success} /> : null}

        <Text accessibilityRole="header" style={type.heading}>Penugasan per kelas</Text>
        {!classes.length ? <ScreenState title="Belum ada kelas praktikum" /> : classes.map(row => {
          const person = data.asprak.find(item => item.uid === row.asistenId);
          return (
            <View key={row.id} style={[surface.panel, styles.card]}>
              <Text style={type.title}>{row.nama}</Text>
              <Text style={type.muted}>{labName(row.lokasiId)}</Text>
              {person
                ? <Text style={type.body}>{person.nama} · {person.email}</Text>
                : <Stamp label="Belum ada Asprak" tone="warning" />}
              <Action label={person ? 'Ganti Asprak atau lab' : 'Tugaskan'} variant="quiet"
                accessibilityLabel={(person ? 'Ganti Asprak ' : 'Tugaskan Asprak ') + row.nama}
                onPress={() => { setSuccess(''); setAssigning(row.id); }} />
            </View>
          );
        })}

        <Text accessibilityRole="header" style={type.heading}>Akun Asprak</Text>
        {!data.asprak.length ? <ScreenState title="Belum ada akun Asprak" /> : data.asprak.map(person => {
          const held = data.classes.filter(row => row.asistenId === person.uid);
          return (
            <View key={person.uid} style={[surface.panel, styles.card]}>
              <Text style={type.title}>{person.nama}</Text>
              <Text style={type.muted}>{person.email}</Text>
              <Text style={type.body}>
                {held.length ? held.map(row => `${row.praktikum} · ${row.nama}`).join('\n') : 'Belum bertugas dalam lingkup Anda.'}
              </Text>
            </View>
          );
        })}
      </ScrollView>
      {assigning !== undefined ? <AssignSheet data={data} course={course} initialKelasId={assigning}
        onSaved={setSuccess} onClose={() => setAssigning(undefined)} /> : null}
      {importing ? <AssignmentImport data={data} course={course} onClose={() => setImporting(false)} /> : null}
    </>
  );
}

const styles = StyleSheet.create({
  card: { padding: space.md, gap: space.xs },
});
