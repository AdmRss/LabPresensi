import * as SecureStore from 'expo-secure-store';
import { Platform } from 'react-native';

const KEY = 'labpresensi.emulatorHost';

/** Hanya terisi pada APK demo jaringan lokal. Development build memakai loopback lewat adb reverse. */
export const lanBuildHost = process.env.EXPO_PUBLIC_EMULATOR_HOST?.trim() ?? '';

/** Emulator hanya boleh dihubungi di jaringan privat, bukan alamat publik. */
export function isPrivateHost(value: string) {
  const parts = value.split('.').map(Number);
  if (!/^\d{1,3}(\.\d{1,3}){3}$/.test(value) || parts.some(part => part > 255)) return false;
  const [a, b] = parts;
  return a === 10 || a === 127 || (a === 192 && b === 168) || (a === 172 && b >= 16 && b <= 31);
}

export function emulatorHost() {
  if (!lanBuildHost) return '127.0.0.1';
  // Ekspor server web mengevaluasi modul ini di Node, tempat penyimpanan perangkat tidak tersedia.
  const saved = Platform.OS === 'web' ? null : SecureStore.getItem(KEY);
  return saved && isPrivateHost(saved) ? saved : lanBuildHost;
}

export function saveEmulatorHost(value: string) {
  SecureStore.setItem(KEY, value);
}
