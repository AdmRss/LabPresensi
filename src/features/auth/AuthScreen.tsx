import { useState } from 'react';
import { KeyboardAvoidingView, Platform, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { Action, Field, FieldGroup, Notice, PasswordField, Segments } from '@/components/Interface';
import { color, radius, space, surface, type } from '@/constants/design';
import { useAuth } from '@/features/auth/AuthContext';
import { loginAccount, registerAccount } from '@/features/auth/authService';
import { missingFirebaseEnvKeys } from '@/features/auth/firebaseEnv';
import { ServerAddress } from '@/features/auth/ServerAddress';
import { lanBuildHost } from '@/lib/emulatorHost';
import { mapFirebaseError } from '@/utils/firebaseError';
import { loginErrors, PASSWORD_MIN, registrationErrors, type FieldErrors } from './validation';

type AuthMode = 'LOGIN' | 'REGISTER';

const MODES = [
  { key: 'LOGIN', label: 'Masuk' },
  { key: 'REGISTER', label: 'Daftar' },
] as const;

const EMPTY = { nama: '', nim: '', email: '', password: '', konfirmasi: '' };

export function AuthScreen() {
  const { notice, clearNotice, refreshProfile } = useAuth();
  const [mode, setMode] = useState<AuthMode>('LOGIN');
  const [form, setForm] = useState(EMPTY);
  const [attempted, setAttempted] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const [retryingProfile, setRetryingProfile] = useState(false);
  const isRegister = mode === 'REGISTER';
  const errors: FieldErrors = !attempted ? {} : isRegister ? registrationErrors(form) : loginErrors(form);

  const change = (key: keyof typeof EMPTY) => (value: string) => {
    setForm(current => ({ ...current, [key]: value }));
    setError(null);
  };

  const switchMode = (nextMode: AuthMode) => {
    if (!pending && nextMode !== mode) {
      setMode(nextMode);
      setAttempted(false);
      setError(null);
    }
  };

  const handleSubmit = async () => {
    if (pending) return;
    setAttempted(true);
    if (Object.keys(isRegister ? registrationErrors(form) : loginErrors(form)).length) {
      setError('Periksa kembali isian yang ditandai.');
      return;
    }

    setPending(true);
    setError(null);
    clearNotice();
    try {
      const result = isRegister ? await registerAccount(form) : await loginAccount(form);
      if (result.ok) setForm(EMPTY);
      else setError(result.message);
    } catch (unexpectedError) {
      setError(mapFirebaseError(unexpectedError));
    } finally {
      setPending(false);
    }
  };

  const handleRetryProfile = async () => {
    if (retryingProfile) return;
    setRetryingProfile(true);
    try {
      await refreshProfile();
    } finally {
      setRetryingProfile(false);
    }
  };

  return (
    <SafeAreaView style={styles.safeArea}>
      <KeyboardAvoidingView behavior={Platform.OS === 'web' ? undefined : 'padding'} style={styles.keyboard}>
        <ScrollView contentContainerStyle={styles.scroll} keyboardShouldPersistTaps="handled">
          <View style={styles.content}>
            <View style={styles.masthead}>
              <Text accessibilityRole="header" style={styles.wordmark}>LabPresensi</Text>
              <Text style={[type.body, styles.mastheadLabel]}>Presensi praktikum</Text>
            </View>

            <View style={[surface.panel, styles.form]}>
              <Segments items={MODES} selected={mode} onChange={switchMode} disabled={pending} label="Akses akun" />
              <Text accessibilityRole="header" style={type.heading}>{isRegister ? 'Buat akun Praktikan' : 'Masuk ke akun'}</Text>
              {isRegister ? (
                <Text style={type.muted}>Kelas dan praktikum tidak dipilih di sini. Asisten Laboratorium yang akan mendaftarkanmu.</Text>
              ) : null}

              {missingFirebaseEnvKeys.length ? (
                <Notice tone="warning" message={`Konfigurasi Firebase belum lengkap. Isi ${missingFirebaseEnvKeys.join(', ')} pada file .env, lalu jalankan ulang aplikasi.`} />
              ) : null}

              {notice ? (
                <View style={styles.profileNotice}>
                  <Notice message={notice} />
                  <View style={styles.noticeActions}>
                    <Action label="Coba lagi" variant="secondary" busy={retryingProfile} onPress={() => void handleRetryProfile()} />
                    <Action label="Tutup" variant="secondary" onPress={clearNotice} />
                  </View>
                </View>
              ) : null}

              {isRegister ? (
                <>
                  <FieldGroup label="Nama lengkap" error={errors.nama}>
                    <Field accessibilityLabel="Nama lengkap" autoCapitalize="words" autoComplete="name" editable={!pending} onChangeText={change('nama')} value={form.nama} />
                  </FieldGroup>
                  <FieldGroup label="NIM" hint="Nomor Induk Mahasiswa, 14 digit." error={errors.nim}>
                    <Field accessibilityLabel="NIM" autoCapitalize="none" editable={!pending} keyboardType="number-pad" maxLength={14} onChangeText={value => change('nim')(value.replace(/[^0-9]/g, ''))} value={form.nim} />
                  </FieldGroup>
                </>
              ) : null}

              <FieldGroup label="Email" error={errors.email}>
                <Field accessibilityLabel="Email" autoCapitalize="none" autoComplete="email" autoCorrect={false} editable={!pending} keyboardType="email-address" onChangeText={change('email')} placeholder="nama@email.com" value={form.email} />
              </FieldGroup>

              <FieldGroup label="Kata sandi" hint={`Minimal ${PASSWORD_MIN} karakter`} error={errors.password}>
                <PasswordField key={mode} accessibilityLabel="Kata sandi" autoComplete={isRegister ? 'new-password' : 'current-password'} editable={!pending} onChangeText={change('password')} onSubmitEditing={isRegister ? undefined : () => void handleSubmit()} value={form.password} />
              </FieldGroup>

              {isRegister ? (
                <FieldGroup label="Konfirmasi kata sandi" error={errors.konfirmasi}>
                  <PasswordField accessibilityLabel="Konfirmasi kata sandi" autoComplete="new-password" editable={!pending} onChangeText={change('konfirmasi')} onSubmitEditing={() => void handleSubmit()} value={form.konfirmasi} />
                </FieldGroup>
              ) : null}

              {error ? <Notice message={error} /> : null}
              <Action label={isRegister ? 'Daftar' : 'Masuk'} busy={pending} tactile onPress={() => void handleSubmit()} />
            </View>

            {lanBuildHost ? <ServerAddress /> : null}
          </View>
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: { flex: 1, backgroundColor: color.paper },
  keyboard: { flex: 1 },
  scroll: { flexGrow: 1, justifyContent: 'center', paddingHorizontal: space.gutter, paddingVertical: space.lg },
  content: { width: '100%', maxWidth: 460, alignSelf: 'center', gap: space.inset },
  masthead: { backgroundColor: color.blueInk, borderRadius: radius, borderBottomWidth: 4, borderBottomColor: color.cobalt, padding: space.gutter, gap: space.xs },
  mastheadLabel: { color: color.blueWash },
  wordmark: { ...type.display, color: color.onAccent },
  form: { gap: space.inset, padding: space.inset },
  profileNotice: { gap: space.sm },
  noticeActions: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
});
