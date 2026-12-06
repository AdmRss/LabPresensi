// Penyaringan mahasiswa tanpa dependensi UI atau Firebase agar cakupan "Pilih semua" dapat diuji.
export type AcademicFilter = 'semua' | 'kosong' | 'A' | 'B' | 'C' | 'D' | 'E';
export type EnrollmentFilter = 'semua' | 'belum' | 'sudah';

type Student = { uid: string; nama: string; nim: string | null; kelasAkademik?: string | null };
type Class = { pesertaUids: string[] };

/** `classes` berisi kelas pada praktikum yang sedang dikelola. */
export function filterStudents<T extends Student>(students: T[], classes: Class[], filter: {
  search?: string; academic?: AcademicFilter; enrollment?: EnrollmentFilter;
}): T[] {
  const { search = '', academic = 'semua', enrollment = 'semua' } = filter;
  const term = search.trim().toLowerCase();
  const enrolled = new Set(classes.flatMap(row => row.pesertaUids));
  return students.filter(student =>
    (!term || student.nama.toLowerCase().includes(term) || (student.nim ?? '').includes(term))
    && (academic === 'semua' || (academic === 'kosong' ? !student.kelasAkademik : student.kelasAkademik === academic))
    && (enrollment === 'semua' || enrolled.has(student.uid) === (enrollment === 'sudah')));
}
