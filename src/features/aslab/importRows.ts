// Validasi baris impor tanpa dependensi Firebase. Backend tetap memeriksa ulang setiap penyimpanan.
import type { Column } from './csv';

export type RowStatus = 'siap' | 'tinjau' | 'masalah' | 'belum-terdaftar' | 'sudah' | 'ditolak';
export type Draft = { id: number; line: number; values: Record<string, string>; accepted?: boolean; rejected?: boolean };
export type Evaluated<T> = { draft: Draft; status: RowStatus; messages: string[]; data?: T };

export const ROW_STATUS_LABELS: Record<RowStatus, string> = {
  siap: 'Siap',
  tinjau: 'Perlu persetujuan',
  masalah: 'Bermasalah',
  'belum-terdaftar': 'Belum terdaftar',
  sudah: 'Sudah terdaftar',
  ditolak: 'Ditolak',
};

export function countRows(rows: { status: RowStatus }[]) {
  const count = (...statuses: RowStatus[]) => rows.filter(row => statuses.includes(row.status)).length;
  return { total: rows.length, siap: count('siap'), bermasalah: count('masalah', 'tinjau'),
    belumTerdaftar: count('belum-terdaftar'), sudah: count('sudah'), ditolak: count('ditolak') };
}

const key = (value: string) => value.trim().replace(/\s+/g, ' ').toLowerCase();
const validEmail = (value: string) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value);

function rejected<T>(draft: Draft): Evaluated<T> {
  return { draft, status: 'ditolak', messages: ['Baris tidak akan disimpan.'] };
}
const problem = <T>(draft: Draft, message: string): Evaluated<T> => ({ draft, status: 'masalah', messages: [message] });

/** Baris pertama yang tidak ditolak menjadi pemilik nilai; baris berikutnya dengan nilai sama dianggap ganda. */
function firstLines(drafts: Draft[], valueOf: (draft: Draft) => string) {
  const seen = new Map<string, number>();
  for (const draft of drafts) {
    const value = valueOf(draft);
    if (!draft.rejected && value && !seen.has(value)) seen.set(value, draft.id);
  }
  return (draft: Draft) => {
    const owner = seen.get(valueOf(draft));
    return owner === undefined || owner === draft.id ? undefined : drafts.find(row => row.id === owner)?.line;
  };
}

// ---------- Praktikan ----------

export const PRAKTIKAN_COLUMNS: Column[] = [
  { key: 'nim', label: 'NIM', required: true, aliases: ['npm', 'nomorinduk'] },
  { key: 'nama', label: 'Nama (opsional)', aliases: ['name', 'namalengkap'] },
  { key: 'kelas', label: 'Kelas akademik (A–E)', required: true, aliases: ['kelasakademik', 'class'] },
];
export const PRAKTIKAN_TEMPLATE = 'nim,nama,kelas\n24060122140001,Nama Mahasiswa,A\n';

export type StudentRef = { uid: string; nama: string; nim: string | null; kelasAkademik?: string | null };
export type ClassRef = { id: string; nama: string; pesertaUids: string[]; asistenId?: string; lokasiId?: string };
export type EnrollData = {
  uid: string; nama: string; nim: string; kelasId: string; kelasNama: string;
  academic: { from: string | null; to: string };
};

export const academicOf = (value: string) => value.trim().toUpperCase().replace(/^KELAS\s+/, '');

export function evaluateEnrollment(drafts: Draft[], context: {
  students: StudentRef[]; staffNims: Set<string>; classes: ClassRef[]; mapping: Record<string, string | undefined>;
}): Evaluated<EnrollData>[] {
  const byNim = new Map(context.students.flatMap(row => row.nim ? [[row.nim, row] as const] : []));
  const duplicateOf = firstLines(drafts, draft => draft.values.nim?.trim() ?? '');
  return drafts.map(draft => {
    if (draft.rejected) return rejected(draft);
    const nim = draft.values.nim?.trim() ?? '';
    const academic = academicOf(draft.values.kelas ?? '');
    if (!nim) return problem(draft, 'NIM wajib diisi.');
    if (!/^[0-9]{14}$/.test(nim)) return problem(draft, 'NIM harus 14 angka. Pastikan kolom NIM berformat teks.');
    const duplicate = duplicateOf(draft);
    if (duplicate !== undefined) return problem(draft, `NIM ganda dengan baris ${duplicate}.`);
    if (!academic) return problem(draft, 'Kelas akademik wajib diisi.');
    if (!/^[A-E]$/.test(academic)) return problem(draft, `Kelas akademik "${draft.values.kelas}" tidak dikenal. Gunakan A sampai E.`);
    const student = byNim.get(nim);
    if (!student) {
      return context.staffNims.has(nim)
        ? problem(draft, 'NIM milik akun yang bukan praktikan.')
        : { draft, status: 'belum-terdaftar',
          messages: ['Mahasiswa belum mendaftar. Minta ia membuat akun sendiri; impor tidak membuat akun.'] };
    }
    const targetId = draft.values.target || context.mapping[academic];
    if (!targetId) return problem(draft, `Kelas praktikum tujuan untuk kelas akademik ${academic} belum dipetakan.`);
    const target = context.classes.find(row => row.id === targetId);
    if (!target) return problem(draft, 'Kelas tujuan tidak tersedia pada praktikum ini. Buat atau pilih kelas lain.');
    const data: EnrollData = { uid: student.uid, nama: student.nama, nim, kelasId: target.id, kelasNama: target.nama,
      academic: { from: student.kelasAkademik ?? null, to: academic } };
    const messages = [`${student.nama} → ${target.nama}`];
    if (data.academic.from !== academic) {
      messages.push(`Kelas akademik pada akun: ${data.academic.from ?? 'belum ada'}; pada file: ${academic}.`);
    }
    if (target.pesertaUids.includes(student.uid)) {
      return { draft, status: 'sudah', data, messages: [...messages, 'Sudah terdaftar di kelas ini.'] };
    }
    const other = context.classes.find(row => row.pesertaUids.includes(student.uid));
    if (other) {
      return { draft, status: 'masalah', data,
        messages: [...messages, `Sudah terdaftar di kelas ${other.nama}. Gunakan menu Pindah.`] };
    }
    const fileName = draft.values.nama?.trim();
    if (fileName && key(fileName) !== key(student.nama)) {
      messages.push(`Nama pada file berbeda: "${fileName}". Nama akun tidak diubah.`);
      return { draft, status: draft.accepted ? 'siap' : 'tinjau', data, messages };
    }
    return { draft, status: 'siap', data, messages };
  });
}

// ---------- Asprak ----------

export const ASPRAK_COLUMNS: Column[] = [
  { key: 'email', label: 'Email Asprak', required: true },
  { key: 'kelas', label: 'Nama kelas praktikum', required: true, aliases: ['kelaspraktikum', 'class'] },
  { key: 'lab', label: 'Laboratorium (opsional)', aliases: ['laboratorium'] },
];
export const ASPRAK_TEMPLATE = 'email,kelas,lab\nasprak@kampus.ac.id,IF-A,Lab Komputer 1\n';

export type PersonRef = { uid: string; nama: string; email: string };
export type AssignData = { uid: string; nama: string; kelasId: string; kelasNama: string; lokasiId?: string };

export function evaluateAssignments(drafts: Draft[], context: {
  asprak: PersonRef[]; praktikanEmails: Set<string>; classes: ClassRef[]; labs: { id: string; nama: string }[];
}): Evaluated<AssignData>[] {
  const findClass = (value: string) => context.classes.find(row => row.id === value.trim() || key(row.nama) === key(value));
  const duplicateOf = firstLines(drafts, draft => findClass(draft.values.kelas ?? '')?.id ?? '');
  return drafts.map(draft => {
    if (draft.rejected) return rejected(draft);
    const email = (draft.values.email ?? '').trim().toLowerCase();
    if (!email) return problem(draft, 'Email Asprak wajib diisi.');
    if (!validEmail(email)) return problem(draft, 'Format email tidak valid.');
    const person = context.asprak.find(row => row.email.toLowerCase() === email);
    if (!person) {
      return context.praktikanEmails.has(email)
        ? problem(draft, 'Akun ini praktikan. Impor penugasan tidak mengubah peran.')
        : { draft, status: 'belum-terdaftar', messages: ['Akun Asprak belum ada. Akun dibuat lewat provisioning.'] };
    }
    if (!draft.values.kelas?.trim()) return problem(draft, 'Kelas praktikum wajib diisi.');
    const target = findClass(draft.values.kelas);
    if (!target) return problem(draft, `Kelas "${draft.values.kelas}" tidak ada pada praktikum ini.`);
    const duplicate = duplicateOf(draft);
    if (duplicate !== undefined) return problem(draft, `Kelas ini sudah ditugaskan pada baris ${duplicate}.`);
    const labName = draft.values.lab?.trim();
    const lab = labName ? context.labs.find(row => row.id === labName || key(row.nama) === key(labName)) : undefined;
    if (labName && !lab) return problem(draft, `Laboratorium "${labName}" tidak ada pada praktikum ini.`);
    const lokasiId = lab && lab.id !== target.lokasiId ? lab.id : undefined;
    const data: AssignData = { uid: person.uid, nama: person.nama, kelasId: target.id, kelasNama: target.nama, lokasiId };
    const messages = [`${person.nama} → ${target.nama}${lab ? ' · ' + lab.nama : ''}`];
    if (target.asistenId === person.uid && !lokasiId) {
      return { draft, status: 'sudah', data, messages: [...messages, 'Sudah ditugaskan.'] };
    }
    if (target.asistenId && target.asistenId !== person.uid) {
      const current = context.asprak.find(row => row.uid === target.asistenId)?.nama ?? 'Asprak lain';
      messages.push(`Kelas sedang dipegang ${current}. Terima baris untuk menggantinya.`);
      return { draft, status: draft.accepted ? 'siap' : 'tinjau', data, messages };
    }
    return { draft, status: 'siap', data, messages };
  });
}

// ---------- Laboratorium ----------

/** Titik semua lab ditetapkan sistem; isian koordinat dari formulir maupun CSV diabaikan. */
export const LAB_COORDINATE = { latitude: -7.0505, longitude: 110.4403 } as const;

export const LAB_COLUMNS: Column[] = [
  { key: 'nama', label: 'Nama laboratorium', required: true, aliases: ['name', 'lab'] },
  { key: 'praktikum', label: 'Mata kuliah', required: true },
  { key: 'radiusMeters', label: 'Radius (meter)', aliases: ['radius'] },
  { key: 'gracePeriodMinutes', label: 'Toleransi (menit)', aliases: ['graceperiod', 'toleransi'] },
];
export const labTemplate = (course: string) =>
  'nama,praktikum,radiusMeters,gracePeriodMinutes\n'
  + `Lab Komputer 1,"${course.replace(/"/g, '""')}",25,15\n`;

export type LabData = {
  nama: string; praktikum: string; latitude?: number; longitude?: number;
  radiusMeters?: number; gracePeriodMinutes?: number;
};

export function readLab(values: Record<string, string>, courses: string[]): { data?: LabData; errors: string[] } {
  const errors: string[] = [];
  const nama = (values.nama ?? '').trim();
  const praktikum = (values.praktikum ?? '').trim();
  if (!nama) errors.push('Nama laboratorium wajib diisi.');
  if (!courses.includes(praktikum)) errors.push(`Mata kuliah harus salah satu tanggung jawab Anda: ${courses.join(', ')}.`);
  function number(field: string, label: string, check: (value: number) => boolean, rule: string) {
    const raw = (values[field] ?? '').trim();
    if (!raw) return undefined;
    const value = Number(raw);
    if (!Number.isFinite(value) || !check(value)) errors.push(`${label} ${rule}.`);
    return value;
  }
  const radiusMeters = number('radiusMeters', 'Radius', value => value > 0, 'harus lebih besar dari 0');
  const gracePeriodMinutes = number('gracePeriodMinutes', 'Toleransi', value => value > 0, 'harus lebih besar dari 0');
  if (errors.length) return { errors };
  return { errors, data: { nama, praktikum, ...LAB_COORDINATE,
    ...(radiusMeters === undefined ? {} : { radiusMeters }),
    ...(gracePeriodMinutes === undefined ? {} : { gracePeriodMinutes }) } };
}

/** Kelengkapan yang diperlukan agar lab dapat dipakai presensi dan penilaian keterlambatan. */
export function labGaps(data: LabData) {
  return [data.latitude === undefined ? 'koordinat' : '', data.radiusMeters === undefined ? 'radius' : '',
    data.gracePeriodMinutes === undefined ? 'toleransi' : ''].filter(Boolean);
}

export function evaluateLabs(drafts: Draft[], context: { courses: string[]; existingNames: string[] }): Evaluated<LabData>[] {
  const existing = new Set(context.existingNames.map(key));
  const duplicateOf = firstLines(drafts, draft => key(draft.values.nama ?? ''));
  return drafts.map(draft => {
    if (draft.rejected) return rejected(draft);
    const { data, errors } = readLab(draft.values, context.courses);
    if (!data) return { draft, status: 'masalah', messages: errors };
    if (existing.has(key(data.nama))) return { draft, status: 'sudah', data, messages: ['Nama laboratorium sudah terdaftar.'] };
    const duplicate = duplicateOf(draft);
    if (duplicate !== undefined) return problem(draft, `Nama laboratorium ganda dengan baris ${duplicate}.`);
    const gaps = labGaps(data);
    if (gaps.length) {
      return { draft, status: draft.accepted ? 'siap' : 'tinjau', data,
        messages: [`Belum ada ${gaps.join(', ')}. Lab belum bisa dipakai penuh untuk presensi atau denda.`] };
    }
    return { draft, status: 'siap', data, messages: [data.praktikum] };
  });
}
