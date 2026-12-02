import { useEffect, useMemo, useState } from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';
import { collection, getDocs, onSnapshot, query, where } from 'firebase/firestore';

import { Dropdown } from '@/components/Dropdown';
import { Action, Notice, ScreenHeading, ScreenState, Segments, Stamp } from '@/components/Interface';
import { Sheet } from '@/components/Sheet';
import { space, surface, type } from '@/constants/design';
import { db } from '@/lib/firebase';
import type { AppUser, Kelas } from '@/types';
import { mapFirebaseError } from '@/utils/firebaseError';
import { transferAsprakKelas, transferPraktikanKelas } from './aslabService';

type TransferMode = 'PRAKTIKAN' | 'ASPRAK';

const MODE_ITEMS = [
  { key: 'PRAKTIKAN', label: 'Pindah Praktikan' },
  { key: 'ASPRAK', label: 'Pindah Asprak' },
] as const;

export function AslabTransferTab() {
  const [mode, setMode] = useState<TransferMode>('PRAKTIKAN');
  const [kelasList, setKelasList] = useState<Kelas[]>();
  const [usersById, setUsersById] = useState<Map<string, AppUser>>(new Map());
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);

  const [fromKelasId, setFromKelasId] = useState('');
  const [toKelasId, setToKelasId] = useState('');
  const [selectedMemberUid, setSelectedMemberUid] = useState('');
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [actionError, setActionError] = useState('');
  const [actionSuccess, setActionSuccess] = useState('');

  useEffect(() => {
    const unsub = onSnapshot(
      collection(db, 'kelas'),
      snap => {
        const list = snap.docs
          .map(d => ({ ...(d.data() as Kelas), id: d.id }))
          .filter(k => !k.archived);
        setKelasList(list);
      },
      err => setError(mapFirebaseError(err)),
    );
    return () => unsub();
  }, []);

  useEffect(() => {
    let active = true;
    void Promise.all([
      getDocs(query(collection(db, 'users'), where('role', '==', 'PRAKTIKAN'))),
      getDocs(query(collection(db, 'users'), where('role', '==', 'ASISTEN'))),
    ])
      .then(([pSnap, aSnap]) => {
        if (!active) return;
        const map = new Map<string, AppUser>();
        pSnap.docs.forEach(d => map.set(d.id, { ...(d.data() as AppUser), uid: d.id }));
        aSnap.docs.forEach(d => map.set(d.id, { ...(d.data() as AppUser), uid: d.id }));
        setUsersById(map);
      })
      .catch(err => {
        if (active) setError(mapFirebaseError(err));
      });
    return () => { active = false; };
  }, []);

  const kelasById = useMemo(
    () => new Map<string, Kelas>((kelasList ?? []).map(k => [k.id, k])),
    [kelasList],
  );

  const fromKelas = fromKelasId ? kelasById.get(fromKelasId) : undefined;
  const toKelas = toKelasId ? kelasById.get(toKelasId) : undefined;

  const memberOptions = useMemo(() => {
    if (!fromKelas) return [];
    if (mode === 'PRAKTIKAN') {
      return (fromKelas.pesertaUids ?? []).map(uid => {
        const u = usersById.get(uid);
        return {
          id: uid,
          label: u ? `${u.nama} (${u.nim ?? uid})` : uid,
        };
      });
    }
    if (!fromKelas.asistenId) return [];
    const u = usersById.get(fromKelas.asistenId);
    return [
      {
        id: fromKelas.asistenId,
        label: u ? `${u.nama} (${u.email})` : fromKelas.asistenId,
      },
    ];
  }, [fromKelas, mode, usersById]);

  const targetKelasOptions = useMemo(
    () =>
      (kelasList ?? [])
        .filter(k => k.id !== fromKelasId)
        .map(k => ({
          id: k.id,
          label: `${k.praktikum} · ${k.nama}`,
        })),
    [kelasList, fromKelasId],
  );

  const openConfirmation = () => {
    setActionError('');
    setActionSuccess('');
    if (!fromKelasId || !toKelasId || !selectedMemberUid) {
      setActionError('Pilih kelas asal, anggota yang dipindahkan, dan kelas tujuan.');
      return;
    }
    if (fromKelasId === toKelasId) {
      setActionError('Kelas asal dan kelas tujuan tidak boleh sama.');
      return;
    }
    setConfirmOpen(true);
  };

  const executeTransfer = async () => {
    if (saving || !fromKelasId || !toKelasId || !selectedMemberUid) return;
    setSaving(true);
    setActionError('');
    setActionSuccess('');

    const res =
      mode === 'PRAKTIKAN'
        ? await transferPraktikanKelas({
            fromKelasId,
            toKelasId,
            praktikanUid: selectedMemberUid,
          })
        : await transferAsprakKelas({
            fromKelasId,
            toKelasId,
            asprakUid: selectedMemberUid,
          });

    setSaving(false);
    setConfirmOpen(false);

    if (!res.ok) {
      setActionError(res.message);
      return;
    }

    const memberLabel = usersById.get(selectedMemberUid)?.nama ?? selectedMemberUid;
    setActionSuccess(
      `Pemindahan ${memberLabel} dari ${fromKelas?.nama ?? fromKelasId} ke ${toKelas?.nama ?? toKelasId} berhasil (jadwal sesi tidak diubah).`,
    );
    setSelectedMemberUid('');
  };

  const selectedMember = selectedMemberUid ? usersById.get(selectedMemberUid) : undefined;
  const replacementUid = toKelas?.asistenId;
  const replacementName = replacementUid ? usersById.get(replacementUid)?.nama ?? replacementUid : null;

  return (
    <>
      <ScrollView contentContainerStyle={surface.page}>
        <ScreenHeading title="Pemindahan Praktikan & Asprak" />
        <Segments
          items={MODE_ITEMS}
          selected={mode}
          onChange={next => {
            setMode(next);
            setSelectedMemberUid('');
            setActionError('');
            setActionSuccess('');
          }}
          label="Mode pemindahan"
        />

        {error ? <Notice message={error} /> : null}

        {!kelasList ? (
          <ScreenState title="Memuat data kelas..." loading />
        ) : kelasList.length < 2 ? (
          <ScreenState
            title="Butuh minimal 2 kelas"
            description="Pemindahan memerlukan kelas asal dan kelas tujuan yang tersedia."
          />
        ) : (
          <View style={[surface.panel, styles.card]}>
            <Text style={type.title}>Pilih kelas dan anggota</Text>
            <Text style={type.muted}>
              {mode === 'PRAKTIKAN' ? 'Peserta akan berpindah ke kelas tujuan.' : 'Jika kelas tujuan sudah memiliki Asprak, kedua Asprak akan bertukar kelas.'}
            </Text>

            <Dropdown
              label="Kelas asal"
              value={fromKelasId}
              disabled={saving}
              options={(kelasList ?? []).map(k => ({ id: k.id, label: `${k.praktikum} · ${k.nama}` }))}
              onChange={val => {
                setFromKelasId(val);
                setSelectedMemberUid('');
                if (toKelasId === val) setToKelasId('');
              }}
            />

            <Dropdown
              label={mode === 'PRAKTIKAN' ? 'Praktikan yang dipindahkan' : 'Asprak yang dipindahkan'}
              value={selectedMemberUid}
              disabled={saving || !fromKelasId}
              options={memberOptions}
              onChange={setSelectedMemberUid}
            />

            <Dropdown
              label="Kelas tujuan"
              value={toKelasId}
              disabled={saving || !fromKelasId}
              options={targetKelasOptions}
              onChange={setToKelasId}
            />

            {actionError ? <Notice message={actionError} /> : null}
            {actionSuccess ? <Notice message={actionSuccess} tone="success" /> : null}

            <Action
              label="Tinjau & konfirmasi pemindahan"
              disabled={saving || !fromKelas || !toKelas || !memberOptions.some(member => member.id === selectedMemberUid)}
              onPress={openConfirmation}
            />
          </View>
        )}

        {(kelasList ?? []).map(k => (
          <View key={k.id} style={[surface.panel, styles.card]}>
            <Text style={type.title}>{k.praktikum} · {k.nama}</Text>
            <Stamp label={`${k.pesertaUids?.length ?? 0} peserta`} />
            <Text style={type.muted}>
              Asprak: {usersById.get(k.asistenId)?.nama ?? (k.asistenId || 'Belum ada')}
            </Text>
          </View>
        ))}
      </ScrollView>

      {confirmOpen ? (
        <Sheet
          visible
          title="Konfirmasi Pemindahan"
          onClose={() => { if (!saving) setConfirmOpen(false); }}
          footer={
            <>
              <Action label="Batal" variant="secondary" disabled={saving} onPress={() => setConfirmOpen(false)} />
              <Action label={mode === 'ASPRAK' && replacementName ? 'Konfirmasi pertukaran' : 'Konfirmasi pindah'}
                busy={saving} onPress={() => void executeTransfer()} />
            </>
          }
        >
          <View style={[surface.panel, styles.card]}>
            <Text style={type.label}>Ringkasan Pemindahan ({mode})</Text>
            <Text style={type.body}>
              Anggota: {selectedMember ? `${selectedMember.nama} (${selectedMember.nim ?? selectedMember.email})` : selectedMemberUid}
            </Text>
            <Text style={type.body}>
              Dari: {fromKelas ? `${fromKelas.praktikum} · ${fromKelas.nama}` : fromKelasId}
            </Text>
            <Text style={type.body}>
              Ke: {toKelas ? `${toKelas.praktikum} · ${toKelas.nama}` : toKelasId}
            </Text>
            {mode === 'ASPRAK' && replacementName
              ? <Notice tone="warning" message={`${replacementName} akan menjadi Asprak kelas asal.`} />
              : null}
            <Text style={type.muted}>
              {mode === 'ASPRAK'
                ? 'Penanggung jawab kelas berubah. Sesi yang sudah dibuat tetap tercatat atas nama Asprak sebelumnya.'
                : 'Keanggotaan kelas berubah. Jadwal sesi tetap sama.'}
            </Text>
          </View>
        </Sheet>
      ) : null}
    </>
  );
}

const styles = StyleSheet.create({
  card: { padding: space.inset, gap: space.sm, marginBottom: space.sm },
});

