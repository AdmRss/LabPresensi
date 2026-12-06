import { ScreenState } from '@/components/Interface';

/** Akun praktikan yang belum didaftarkan Aslab ke praktikum mana pun. */
export function UnenrolledState() {
  return <ScreenState title="Belum ada praktikum yang terdaftar."
    description="Jadwal dan kegiatan praktikum akan muncul setelah kamu didaftarkan oleh Asisten Laboratorium." />;
}
