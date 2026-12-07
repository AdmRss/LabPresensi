// Validasi akun tanpa dependensi, dipakai layar, service, dan pengujian.
export type LoginInput = {
  email: string;
  password: string;
};

export type RegisterInput = LoginInput & {
  nama: string;
  nim: string;
  konfirmasi: string;
};

export type FieldErrors = Partial<Record<'nama' | 'nim' | 'email' | 'password' | 'konfirmasi', string>>;

export const validNim = (nim: string) => /^[0-9]{14}$/.test(nim);
export const PASSWORD_MIN = 6;
export const NAME_MAX = 100;

export function profileErrors(input: Pick<RegisterInput, 'nama' | 'nim'>): FieldErrors {
  const errors: FieldErrors = {};
  if (!input.nama.trim()) errors.nama = 'Nama wajib diisi.';
  else if (input.nama.trim().length > NAME_MAX) errors.nama = `Nama maksimal ${NAME_MAX} karakter.`;
  // NIM diperlakukan sebagai teks agar angka nol di depan tidak hilang.
  if (!validNim(input.nim)) errors.nim = 'NIM harus terdiri dari 14 angka.';
  return errors;
}

export function loginErrors(input: LoginInput): FieldErrors {
  const errors: FieldErrors = {};
  if (!input.email.trim()) errors.email = 'Email wajib diisi.';
  else if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(input.email.trim())) errors.email = 'Format email tidak valid.';
  if (!input.password) errors.password = 'Kata sandi wajib diisi.';
  return errors;
}

export function registrationErrors(input: RegisterInput): FieldErrors {
  const errors: FieldErrors = { ...profileErrors(input), ...loginErrors(input) };
  if (input.password && input.password.length < PASSWORD_MIN) errors.password = `Kata sandi minimal ${PASSWORD_MIN} karakter.`;
  if (!input.konfirmasi) errors.konfirmasi = 'Ulangi kata sandi.';
  else if (input.konfirmasi !== input.password) errors.konfirmasi = 'Konfirmasi kata sandi tidak sama.';
  return errors;
}

export function firstError(errors: FieldErrors): string | null {
  return errors.nama ?? errors.nim ?? errors.email ?? errors.password ?? errors.konfirmasi ?? null;
}
