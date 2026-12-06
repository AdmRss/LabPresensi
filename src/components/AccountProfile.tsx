import { useState } from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';

import { Action, Notice, ScreenHeading } from '@/components/Interface';
import { LogoutAction } from '@/components/LogoutAction';
import { space, surface, type } from '@/constants/design';
import { refreshVerification, resendVerification } from '@/features/auth/authService';
import { roleLabels } from '@/features/auth/roleLabels';
import { auth } from '@/lib/firebase';
import type { AppUser } from '@/types';

export function AccountProfile({ user }: { user: AppUser }) {
  return (
    <ScrollView contentContainerStyle={surface.page}>
      <ScreenHeading title="Profil" />
      <View style={[surface.panel, styles.card]}>
        <ProfileField label="Nama" value={user.nama} />
        {user.nim ? <ProfileField label="NIM" value={user.nim} /> : null}
        {user.role === 'praktikan' ? <ProfileField label="Kelas akademik" value={user.kelasAkademik ?? 'Belum ditetapkan Asisten Lab'} /> : null}
        <ProfileField label="Email" value={user.email} />
        <ProfileField label="Peran" value={roleLabels[user.role]} />
      </View>
      {user.role === 'praktikan' ? <EmailVerification /> : null}
      <LogoutAction variant="danger" />
    </ScrollView>
  );
}

// Verifikasi email bersifat informasi. Akses praktikum tetap ditentukan pendaftaran oleh Aslab.
function EmailVerification() {
  const [verified, setVerified] = useState(auth.currentUser?.emailVerified === true);
  const [busy, setBusy] = useState<'send' | 'check'>();
  const [message, setMessage] = useState<{ text: string; tone: 'info' | 'danger' }>();

  async function send() {
    setBusy('send');
    const result = await resendVerification();
    setMessage(result.ok ? { text: 'Tautan verifikasi dikirim ke email Anda.', tone: 'info' }
      : { text: result.message, tone: 'danger' });
    setBusy(undefined);
  }

  async function check() {
    setBusy('check');
    const result = await refreshVerification();
    if (result.ok) setVerified(result.data);
    setMessage(result.ok ? { text: result.data ? 'Email sudah terverifikasi.' : 'Email belum terverifikasi.', tone: 'info' }
      : { text: result.message, tone: 'danger' });
    setBusy(undefined);
  }

  return (
    <View style={[surface.panel, styles.card]}>
      <ProfileField label="Verifikasi email" value={verified ? 'Terverifikasi' : 'Belum terverifikasi'} />
      {message ? <Notice tone={message.tone} message={message.text} /> : null}
      {verified ? null : <>
        <Action label="Kirim tautan verifikasi" variant="secondary" busy={busy === 'send'} disabled={!!busy} onPress={() => void send()} />
        <Action label="Periksa status" variant="quiet" busy={busy === 'check'} disabled={!!busy} onPress={() => void check()} />
      </>}
    </View>
  );
}

function ProfileField({ label, value }: { label: string; value: string }) {
  return (
    <View style={styles.field}>
      <Text style={type.muted}>{label}</Text>
      <Text selectable style={type.body}>{value}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  card: { gap: space.inset, padding: space.inset },
  field: { gap: space.xs },
});
