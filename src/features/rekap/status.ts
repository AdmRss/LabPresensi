// Aturan status kehadiran tanpa dependensi. Tidak ada catatan presensi palsu: status tanpa catatan
// diturunkan dari status sesi.
export const EXCUSED = 'Tidak hadir dengan izin' as const;

export type AttendanceStatus =
  | 'Tepat waktu'
  | 'Terlambat'
  | 'Hadir'
  | typeof EXCUSED
  | 'Belum hadir'
  | 'Tidak hadir'
  | 'Belum dibuka'
  | 'Dibatalkan';

type Record = { statusKeterlambatan?: string } | undefined;

export function attendanceStatus({ excused, record, sessionStatus }: {
  excused: boolean; record: Record; sessionStatus: string;
}): AttendanceStatus {
  // Sesi yang dibatalkan tidak dihitung hadir, izin, maupun tidak hadir.
  if (sessionStatus === 'DIBATALKAN') return 'Dibatalkan';
  if (excused) return EXCUSED;
  if (record) {
    // 'Hadir' berarti toleransi belum atau tidak dapat dinilai backend.
    return record.statusKeterlambatan === 'TERLAMBAT' ? 'Terlambat'
      : record.statusKeterlambatan === 'TEPAT_WAKTU' ? 'Tepat waktu' : 'Hadir';
  }
  return sessionStatus === 'DIBUKA' ? 'Belum hadir' : sessionStatus === 'DITUTUP' ? 'Tidak hadir' : 'Belum dibuka';
}

export const isPresent = (status: AttendanceStatus) => status === 'Tepat waktu' || status === 'Terlambat' || status === 'Hadir';

export function summarize(rows: { status: AttendanceStatus }[]) {
  const count = (...statuses: AttendanceStatus[]) => rows.filter(row => statuses.includes(row.status)).length;
  return {
    peserta: rows.length,
    hadir: count('Tepat waktu', 'Terlambat', 'Hadir'),
    tepatWaktu: count('Tepat waktu'),
    terlambat: count('Terlambat'),
    belumDinilai: count('Hadir'),
    izin: count(EXCUSED),
    belumHadir: count('Belum hadir', 'Belum dibuka'),
    tidakHadir: count('Tidak hadir'),
  };
}

export const statusTone = (status: AttendanceStatus) =>
  status === 'Tepat waktu' || status === 'Hadir' ? 'success' as const
    : status === 'Terlambat' ? 'warning' as const
      : status === EXCUSED ? 'info' as const
        : status === 'Tidak hadir' ? 'danger' as const : 'neutral' as const;
