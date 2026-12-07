import {
  createUserWithEmailAndPassword,
  deleteUser,
  sendEmailVerification,
  signInWithEmailAndPassword,
  signOut,
  type User as FirebaseUser,
} from 'firebase/auth';
import { doc, getDoc, serverTimestamp, writeBatch } from 'firebase/firestore';

import { auth, db } from '@/lib/firebase';
import type { AppUser, Result } from '@/types';
import { mapFirebaseError } from '@/utils/firebaseError';
import { firstError, loginErrors, profileErrors, registrationErrors, type LoginInput, type RegisterInput } from './validation';

export type { LoginInput, RegisterInput };

const NIM_TAKEN = 'NIM ini sudah terdaftar pada akun lain. Hubungi Asisten Laboratorium bila itu NIM Anda.';

function getFirebaseCode(error: unknown): string {
  if (typeof error === 'object' && error !== null && 'code' in error) {
    const code = (error as { code?: unknown }).code;
    if (typeof code === 'string' && code.length > 0) {
      return code;
    }
  }

  return 'unknown';
}

function failure(error: unknown) {
  return { ok: false as const, code: getFirebaseCode(error), message: mapFirebaseError(error) };
}

/**
 * Login dengan Firebase Auth. Profil `users/{uid}` dimuat oleh AuthContext
 * sehingga penanganan profil hilang/invalid hanya ada di satu tempat.
 */
export async function loginAccount(input: LoginInput): Promise<Result<void>> {
  const message = firstError(loginErrors(input));
  if (message) return { ok: false, code: 'INVALID_INPUT', message };
  try {
    await signInWithEmailAndPassword(auth, input.email.trim(), input.password);
    return { ok: true, data: undefined };
  } catch (error) {
    return failure(error);
  }
}

// Auth bisa mengumumkan UID baru sebelum penulisan profil selesai.
let pendingRegistration: Promise<Result<AppUser>> | null = null;

export async function waitForRegistration() {
  await pendingRegistration;
}

export async function registerAccount(input: RegisterInput): Promise<Result<AppUser>> {
  if (pendingRegistration) return { ok: false, code: 'BUSY', message: 'Pendaftaran sedang berlangsung.' };
  pendingRegistration = createAccountAndProfile(input);
  try { return await pendingRegistration; }
  finally { pendingRegistration = null; }
}

/**
 * Membuat akun Auth lalu profil praktikan beserta klaim NIM dalam satu batch.
 * Jika batch gagal, akun Auth yang baru dibuat dihapus agar tidak tersisa akun setengah jadi.
 * Pendaftaran tidak memilih kelas atau praktikum; penempatan dilakukan Aslab.
 */
async function createAccountAndProfile(input: RegisterInput): Promise<Result<AppUser>> {
  const message = firstError(registrationErrors(input));
  if (message) return { ok: false, code: 'INVALID_INPUT', message };

  let createdUser: FirebaseUser;
  try {
    createdUser = (await createUserWithEmailAndPassword(auth, input.email.trim(), input.password)).user;
  } catch (error) {
    return failure(error);
  }

  const saved = await writeProfile(createdUser, input);
  if (!saved.ok) {
    try {
      await deleteUser(createdUser);
    } catch {
      return { ok: false, code: 'PROFILE_INCOMPLETE',
        message: saved.message + ' Akun email sudah dibuat; masuk dengan email tersebut untuk melengkapi profil.' };
    }
    return saved;
  }
  // Verifikasi email bersifat informasi; kegagalan mengirim tidak membatalkan pendaftaran.
  await sendEmailVerification(createdUser).catch(() => {});
  return saved;
}

async function writeProfile(user: FirebaseUser, input: Pick<RegisterInput, 'nama' | 'nim'>): Promise<Result<AppUser>> {
  const profile: AppUser = {
    uid: user.uid,
    nama: input.nama.trim(),
    email: user.email ?? '',
    role: 'praktikan',
    nim: input.nim,
    createdAt: new Date().toISOString(),
  };
  const claim = doc(db, 'nim', input.nim);
  try {
    const batch = writeBatch(db);
    batch.set(doc(db, 'users', user.uid), profile);
    batch.set(claim, { uid: user.uid, createdAt: serverTimestamp() });
    await batch.commit();
    return { ok: true, data: profile };
  } catch (error) {
    // Rules menolak seluruh batch bila NIM sudah diklaim, termasuk oleh pendaftaran yang bersamaan.
    // Rules hanya mengizinkan membaca klaim yang kosong atau milik sendiri.
    const taken = await getDoc(claim).then(() => false)
      .catch(reason => (reason as { code?: string })?.code === 'permission-denied');
    if (taken) return { ok: false, code: 'NIM_TAKEN', message: NIM_TAKEN };
    return failure(error);
  }
}

/** Untuk akun Auth yang profilnya belum tersimpan, misalnya aplikasi tertutup saat mendaftar. */
export async function completeProfile(input: Pick<RegisterInput, 'nama' | 'nim'>): Promise<Result<AppUser>> {
  const message = firstError(profileErrors(input));
  if (message) return { ok: false, code: 'INVALID_INPUT', message };
  const user = auth.currentUser;
  if (!user) return { ok: false, code: 'unauthenticated', message: 'Silakan masuk kembali.' };
  return writeProfile(user, input);
}

export async function resendVerification(): Promise<Result<void>> {
  if (!auth.currentUser) return { ok: false, code: 'unauthenticated', message: 'Silakan masuk kembali.' };
  try {
    await sendEmailVerification(auth.currentUser);
    return { ok: true, data: undefined };
  } catch (error) {
    return failure(error);
  }
}

export async function refreshVerification(): Promise<Result<boolean>> {
  const user = auth.currentUser;
  if (!user) return { ok: false, code: 'unauthenticated', message: 'Silakan masuk kembali.' };
  try {
    await user.reload();
    return { ok: true, data: user.emailVerified };
  } catch (error) {
    return failure(error);
  }
}

export async function logoutAccount(): Promise<Result<void>> {
  try {
    await signOut(auth);
    return { ok: true, data: undefined };
  } catch (error) {
    return failure(error);
  }
}
