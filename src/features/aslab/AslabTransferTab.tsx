import { useState, type ReactNode } from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';

import { Dropdown } from '@/components/Dropdown';
import { Action, Field, Notice, ScreenHeading, ScreenState, Segments } from '@/components/Interface';
import { Sheet } from '@/components/Sheet';
import { space, surface, type } from '@/constants/design';
import { describeOutcome, transferAsprakKelas, transferPraktikanKelas } from './aslabService';
import type { AslabData } from './useAslabData';

const MODES = [{ key: 'praktikan', label: 'Praktikan' }, { key: 'asprak', label: 'Asprak' }] as const;
type Mode = (typeof MODES)[number]['key'];

export function AslabTransferTab({ data, course, selector }: { data: AslabData; course: string; selector: ReactNode }) {
  const [mode, setMode] = useState<Mode>('praktikan');
  const [fromId, setFromId] = useState('');
  const [toId, setToId] = useState('');
  const [memberUid, setMemberUid] = useState('');
  const [term, setTerm] = useState('');
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');

  const classes = data.classes.filter(row => row.praktikum === course);
  const from = classes.find(row => row.id === fromId);
  const to = classes.find(row => row.id === toId && row.id !== fromId);
  const people = new Map([...data.praktikan, ...data.asprak].map(row => [row.uid, row]));
  const memberIds = !from ? [] : mode === 'praktikan' ? from.pesertaUids : from.asistenId ? [from.asistenId] : [];
  const query = term.trim().toLowerCase();
  const options = memberIds.map(uid => {
    const person = people.get(uid);
    return { id: uid, label: person ? `${person.nama} (${mode === 'praktikan' ? person.nim ?? '—' : person.email})` : 'Akun tidak dikenal' };
  }).filter(option => !query || option.id === memberUid || option.label.toLowerCase().includes(query));
  // Pilihan yang sudah tidak berada di kelas asal (misalnya baru saja dipindahkan) tidak dipakai.
  const member = memberIds.includes(memberUid) ? people.get(memberUid) : undefined;
  const replacement = mode === 'asprak' && to?.asistenId ? people.get(to.asistenId)?.nama ?? 'Asprak lain' : undefined;

  function reset() {
    setMemberUid('');
    setTerm('');
    setError('');
    setSuccess('');
  }

  async function execute() {
    if (!member || !from || !to || busy) return;
    setBusy(true);
    setError('');
    const params = { fromKelasId: from.id, toKelasId: to.id };
    const result = mode === 'praktikan'
      ? await transferPraktikanKelas({ ...params, praktikanUid: member.uid })
      : await transferAsprakKelas({ ...params, asprakUid: member.uid });
    setBusy(false);
    setConfirming(false);
    if (!result.ok) return setError(result.message);
    setSuccess(`${member.nama} dipindahkan dari ${from.nama} ke ${to.nama}. ${describeOutcome(result.data)}`.trim());
    setMemberUid('');
  }

  return (
    <>
      <ScrollView contentContainerStyle={[surface.page, surface.column]} keyboardShouldPersistTaps="handled">
        <ScreenHeading title="Pemindahan kelas">{selector}</ScreenHeading>
        <Segments items={MODES} selected={mode} onChange={next => { setMode(next); reset(); }} label="Yang dipindahkan" />
        <Text style={type.muted}>
          {mode === 'praktikan'
            ? 'Praktikan pindah kelas pada praktikum yang sama. Akun, peran, presensi, izin, dan tagihan tidak berubah.'
            : 'Memindahkan penugasan Asprak antarkelas. Bila kelas tujuan sudah punya Asprak, keduanya bertukar. Kewenangan Asisten Lab tidak ikut berpindah.'}
        </Text>
        {classes.length < 2 ? (
          <ScreenState title="Perlu minimal dua kelas" description="Pemindahan memerlukan kelas asal dan kelas tujuan." />
        ) : (
          <View style={[surface.panel, styles.card]}>
            <Dropdown label="Kelas asal" value={from?.id ?? ''} disabled={busy}
              options={classes.map(row => ({ id: row.id, label: row.nama }))}
              onChange={value => { setFromId(value); reset(); }} />
            {mode === 'praktikan' && memberIds.length > 8 ? (
              <Field accessibilityLabel="Cari anggota" placeholder="Cari nama atau NIM" autoCapitalize="none"
                value={term} onChangeText={setTerm} />
            ) : null}
            <Dropdown label={mode === 'praktikan' ? 'Praktikan yang dipindahkan' : 'Asprak yang dipindahkan'}
              value={member?.uid ?? ''} disabled={busy || !from} options={options}
              onChange={value => { setMemberUid(value); setError(''); setSuccess(''); }} />
            <Dropdown label="Kelas tujuan" value={to?.id ?? ''} disabled={busy || !from}
              options={classes.filter(row => row.id !== fromId).map(row => ({ id: row.id, label: row.nama }))}
              onChange={value => { setToId(value); setError(''); setSuccess(''); }} />
            <Action label="Tinjau pemindahan" disabled={!member || !to || busy} onPress={() => { setError(''); setConfirming(true); }} />
          </View>
        )}
        {error ? <Notice message={error} /> : null}
        {success ? <Notice tone="success" message={success} /> : null}
      </ScrollView>

      {confirming && member && from && to ? (
        <Sheet visible title="Konfirmasi pemindahan" onClose={() => { if (!busy) setConfirming(false); }}
          footer={<>
            <Action label="Batal" variant="secondary" disabled={busy} onPress={() => setConfirming(false)} />
            <Action label={replacement ? 'Konfirmasi pertukaran' : 'Konfirmasi pindah'} busy={busy} onPress={() => void execute()} />
          </>}>
          <Text style={type.title}>{member.nama}</Text>
          <Text style={type.body}>Dari: {course} · {from.nama}</Text>
          <Text style={type.body}>Ke: {course} · {to.nama}</Text>
          {replacement ? <Notice tone="warning" message={`${replacement} akan menjadi Asprak ${from.nama}.`} /> : null}
          <Text style={type.muted}>
            {mode === 'asprak'
              ? 'Sesi selesai dan rekapnya tetap milik Asprak sebelumnya. Sesi mendatang beserta izinnya diserahterimakan tanpa mengubah jadwal.'
              : 'Hanya keanggotaan kelas yang berubah. Riwayat dan jadwal sesi tidak diubah.'}
          </Text>
          <Text style={type.muted}>Pemindahan ditolak selama salah satu kelas memiliki sesi yang sedang dibuka.</Text>
        </Sheet>
      ) : null}
    </>
  );
}

const styles = StyleSheet.create({
  card: { padding: space.inset, gap: space.sm },
});
