import { useState } from 'react';
import { KeyboardAvoidingView, Platform, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { Action, Field, FieldGroup, Notice } from '@/components/Interface';
import { color, space, surface, type } from '@/constants/design';
import { mapFirebaseError } from '@/utils/firebaseError';
import { useAuth } from './AuthContext';
import { completeProfile } from './authService';
import { profileErrors, type FieldErrors } from './validation';

/** Akun Auth tanpa profil: pemilik melengkapi nama dan NIM, lalu menjadi praktikan seperti pendaftar lain. */
export function CompleteProfileScreen({ email }: { email: string }) {
  const { logout, refreshProfile } = useAuth();
  const [nama, setNama] = useState('');
  const [nim, setNim] = useState('');
  const [attempted, setAttempted] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const errors: FieldErrors = attempted ? profileErrors({ nama, nim }) : {};

  async function save() {
    if (pending) return;
    setAttempted(true);
    if (Object.keys(profileErrors({ nama, nim })).length) return;
    setPending(true);
    setError('');
    const result = await completeProfile({ nama, nim });
    if (result.ok) await refreshProfile();
    else setError(result.message);
    setPending(false);
  }

  return (
    <SafeAreaView style={styles.safeArea}>
      <KeyboardAvoidingView behavior={Platform.OS === 'web' ? undefined : 'padding'} style={styles.safeArea}>
        <ScrollView contentContainerStyle={styles.scroll} keyboardShouldPersistTaps="handled">
          <View style={[surface.panel, styles.form]}>
            <Text accessibilityRole="header" style={type.heading}>Lengkapi profil</Text>
            <Text style={type.muted}>Akun {email} belum memiliki profil. Isi data berikut untuk melanjutkan.</Text>
            <FieldGroup label="Nama lengkap" error={errors.nama}>
              <Field accessibilityLabel="Nama lengkap" autoCapitalize="words" editable={!pending} onChangeText={setNama} value={nama} />
            </FieldGroup>
            <FieldGroup label="NIM" hint="Nomor Induk Mahasiswa, 14 digit." error={errors.nim}>
              <Field accessibilityLabel="NIM" editable={!pending} keyboardType="number-pad" maxLength={14} onChangeText={value => setNim(value.replace(/[^0-9]/g, ''))} value={nim} />
            </FieldGroup>
            {error ? <Notice message={error} /> : null}
            <Action label="Simpan profil" busy={pending} onPress={() => void save()} />
            <Action label="Keluar" variant="secondary" disabled={pending}
              onPress={() => void logout().catch(reason => setError(mapFirebaseError(reason)))} />
          </View>
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: { flex: 1, backgroundColor: color.paper },
  scroll: { flexGrow: 1, justifyContent: 'center', padding: space.gutter },
  form: { width: '100%', maxWidth: 460, alignSelf: 'center', gap: space.inset, padding: space.inset },
});
