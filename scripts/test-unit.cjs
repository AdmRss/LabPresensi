// Pengujian aturan murni tanpa emulator: node --test scripts/test-unit.cjs
/* global __dirname */
const assert = require('node:assert/strict');
const { readFileSync, existsSync } = require('node:fs');
const path = require('node:path');
const Module = require('node:module');
const test = require('node:test');
const ts = require('typescript');

const root = path.resolve(__dirname, '..');
const cache = new Map();
function load(file) {
  const base = path.resolve(root, file);
  const filename = /\.ts$/.test(base) ? base : base + '.ts';
  if (cache.has(filename)) return cache.get(filename);
  const mod = new Module(filename, module);
  const normal = Module.createRequire(filename);
  mod.filename = filename;
  mod.require = name => name.startsWith('@/') ? load('src/' + name.slice(2))
    : name.startsWith('.') && existsSync(path.resolve(path.dirname(filename), name + '.ts'))
      ? load(path.resolve(path.dirname(filename), name)) : normal(name);
  mod._compile(ts.transpileModule(readFileSync(filename, 'utf8'), { fileName: filename, compilerOptions: {
    module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true } }).outputText, filename);
  cache.set(filename, mod.exports);
  return mod.exports;
}

const csv = load('src/features/aslab/csv');
const rows = load('src/features/aslab/importRows');
const { filterStudents } = load('src/features/aslab/studentFilter');
const status = load('src/features/rekap/status');
const maps = load('src/features/maps/labActivity');
const validation = load('src/features/auth/validation');
const { periodWib, todayWibKey } = load('functions/src/dashboard/period');
const { analyzeReason, redact, CATEGORIES } = load('functions/src/ai/analyze');

const drafts = list => list.map((values, index) => ({ id: index + 1, line: index + 2, values }));
const statuses = list => list.map(row => row.status);

test('CSV: BOM, titik koma, kutip berbaris ganda, urutan kolom bebas dan nol di depan NIM', () => {
  const table = csv.readTable('﻿Kelas;Nama;NIM\r\nA;"Budi; ""B""\nS";00000000000001\r\n\r\n', rows.PRAKTIKAN_COLUMNS);
  assert.equal(table.ok, true);
  assert.deepEqual(table.rows, [{ line: 2, values: { nim: '00000000000001', nama: 'Budi; "B"\nS', kelas: 'A' } }]);
  assert.match(csv.readTable('nim,nama\n1,a', rows.PRAKTIKAN_COLUMNS).message, /kelas/);
  assert.match(csv.readTable('', rows.PRAKTIKAN_COLUMNS).message, /kosong/);
  assert.match(csv.readTable('nim,kelas\n', rows.PRAKTIKAN_COLUMNS).message, /header/);
  assert.match(csv.readTable('nim,kelas\n' + '1,A\n'.repeat(csv.MAX_ROWS + 1), rows.PRAKTIKAN_COLUMNS).message, /maksimal/);
  assert.deepEqual(csv.parseCsv(csv.toCsv([['a,b', 'c"d']]))[0].cells, ['a,b', 'c"d']);
});

test('Impor praktikan: setiap jenis masalah diberi status dan tidak ada yang otomatis mengubah akun', () => {
  const nim = n => '2406000000000' + n;
  const student = (n, extra) => ({ uid: 'u' + n, nama: 'Mahasiswa ' + n, nim: nim(n), ...extra });
  const context = {
    students: [student(1), student(2, { kelasAkademik: 'B' }), student(3), student(4), student(5)],
    staffNims: new Set([nim(9)]),
    classes: [{ id: 'k1', nama: 'IF-A', pesertaUids: ['u4'] }, { id: 'k2', nama: 'IF-B', pesertaUids: ['u5'] }],
    mapping: { A: 'k1', B: 'k2', C: 'hilang' },
  };
  const input = drafts([
    { nim: nim(1), kelas: 'a' }, { nim: nim(2), kelas: 'Kelas A' }, { nim: nim(3), nama: 'Nama Lain', kelas: 'B' },
    { nim: '', kelas: 'A' }, { nim: '12', kelas: 'A' }, { nim: nim(1), kelas: 'A' }, { nim: nim(6), kelas: '' },
    { nim: nim(7), kelas: 'F' }, { nim: nim(8), kelas: 'A' }, { nim: nim(9), kelas: 'A' },
    { nim: nim(4), kelas: 'A' }, { nim: nim(5), kelas: 'A' }, { nim: '24060000000010', kelas: 'D' },
  ]);
  context.students.push({ uid: 'u10', nama: 'Sepuluh', nim: '24060000000010' });
  const result = rows.evaluateEnrollment(input, context);
  assert.deepEqual(statuses(result), ['siap', 'siap', 'tinjau', 'masalah', 'masalah', 'masalah', 'masalah', 'masalah',
    'belum-terdaftar', 'masalah', 'sudah', 'masalah', 'masalah']);
  assert.match(result[5].messages[0], /ganda dengan baris 2/);
  assert.match(result[9].messages[0], /bukan praktikan/);
  assert.match(result[11].messages.join(' '), /Gunakan menu Pindah/);
  assert.match(result[12].messages[0], /belum dipetakan/);
  assert.deepEqual(result[1].data.academic, { from: 'B', to: 'A' });
  assert.equal(result[2].data.nama, 'Mahasiswa 3');
  input[2].accepted = true;
  input[0].rejected = true;
  input[12].values.target = 'k2';
  const again = rows.evaluateEnrollment(input, context);
  assert.deepEqual([again[0].status, again[2].status, again[5].status, again[12].status], ['ditolak', 'siap', 'siap', 'siap']);
  assert.deepEqual(rows.countRows(again), { total: 13, siap: 4, bermasalah: 6, belumTerdaftar: 1, sudah: 1, ditolak: 1 });
});

test('Impor Asprak: tidak mengubah peran, tidak menggandakan kelas, pergantian perlu persetujuan', () => {
  const context = {
    asprak: [{ uid: 'a1', nama: 'Satu', email: 'satu@x.id' }, { uid: 'a2', nama: 'Dua', email: 'dua@x.id' }],
    praktikanEmails: new Set(['mhs@x.id']),
    classes: [{ id: 'k1', nama: 'IF-A', pesertaUids: [], asistenId: 'a1', lokasiId: 'l1' },
      { id: 'k2', nama: 'IF-B', pesertaUids: [], asistenId: '' }, { id: 'k3', nama: 'IF-C', pesertaUids: [], asistenId: 'a2' }],
    labs: [{ id: 'l1', nama: 'Lab 1' }, { id: 'l2', nama: 'Lab 2' }],
  };
  const result = rows.evaluateAssignments(drafts([
    { email: 'SATU@x.id', kelas: 'if-a' }, { email: 'dua@x.id', kelas: 'IF-B', lab: 'lab 2' },
    { email: 'satu@x.id', kelas: 'IF-C' }, { email: 'mhs@x.id', kelas: 'IF-B' }, { email: 'tidak@x.id', kelas: 'IF-B' },
    { email: 'satu@x.id', kelas: 'IF-B' }, { email: 'salah', kelas: 'IF-B' }, { email: 'satu@x.id', kelas: 'IF-Z' },
  ]), context);
  assert.deepEqual(statuses(result), ['sudah', 'siap', 'tinjau', 'masalah', 'belum-terdaftar', 'masalah', 'masalah', 'masalah']);
  assert.equal(result[1].data.lokasiId, 'l2');
  assert.match(result[3].messages[0], /tidak mengubah peran/);
});

test('Impor lab: koordinat tetap, lingkup mata kuliah, nama ganda dan data belum lengkap', () => {
  const full = { nama: 'Lab 1', praktikum: 'PBP', latitude: '-7', longitude: '110', radiusMeters: '20', gracePeriodMinutes: '10' };
  const result = rows.evaluateLabs(drafts([full, { ...full, nama: 'Lab 2', latitude: '95' }, { ...full, nama: 'Lab 3', longitude: '' },
    { ...full, nama: 'Lab 4', praktikum: 'Lain' }, { ...full, nama: 'Lama' }, { nama: 'Lab 5', praktikum: 'PBP' }, full,
    { ...full, nama: 'Lab 6', radiusMeters: '0' }]), { courses: ['PBP'], existingNames: ['lama'] });
  assert.deepEqual(statuses(result), ['siap', 'siap', 'siap', 'masalah', 'sudah', 'tinjau', 'masalah', 'masalah']);
  // Koordinat dari isian diabaikan: semua lab memakai titik tetap.
  for (const row of result.slice(0, 3)) {
    if (row.data) assert.deepEqual([row.data.latitude, row.data.longitude], [-7.0505, 110.4403]);
  }
});

test('Pilih semua hanya mencakup hasil saringan aktif', () => {
  const students = [{ uid: 'a', nama: 'Ana', nim: '1', kelasAkademik: 'A' }, { uid: 'b', nama: 'Bima', nim: '2', kelasAkademik: 'A' },
    { uid: 'c', nama: 'Cici', nim: '3', kelasAkademik: 'B' }, { uid: 'd', nama: 'Dodi', nim: '4' }];
  const classes = [{ pesertaUids: ['b'] }];
  const ids = filter => filterStudents(students, classes, filter).map(row => row.uid);
  assert.deepEqual(ids({ academic: 'A' }), ['a', 'b']);
  assert.deepEqual(ids({ academic: 'A', enrollment: 'belum' }), ['a']);
  assert.deepEqual(ids({ academic: 'kosong' }), ['d']);
  assert.deepEqual(ids({ enrollment: 'sudah' }), ['b']);
  assert.deepEqual(ids({ search: 'CI' }), ['c']);
});

test('Siklus status kehadiran tanpa membuat catatan palsu', () => {
  const of = (sessionStatus, record, excused = false) => status.attendanceStatus({ sessionStatus, record, excused });
  assert.equal(of('BELUM_DIBUKA'), 'Belum dibuka');
  assert.equal(of('DIBUKA'), 'Belum hadir');
  assert.equal(of('DITUTUP'), 'Tidak hadir');
  assert.equal(of('DIBUKA', { statusKeterlambatan: 'TEPAT_WAKTU' }), 'Tepat waktu');
  assert.equal(of('DITUTUP', { statusKeterlambatan: 'TERLAMBAT' }), 'Terlambat');
  assert.equal(of('DIBUKA', {}), 'Hadir');
  assert.equal(of('DITUTUP', { statusKeterlambatan: 'TERLAMBAT' }, true), status.EXCUSED);
  const total = status.summarize(['Tepat waktu', 'Terlambat', 'Belum hadir', status.EXCUSED].map(value => ({ status: value })));
  assert.deepEqual([total.hadir, total.tepatWaktu, total.terlambat, total.izin, total.belumHadir], [2, 1, 1, 1, 1]);
});

test('Peta: koordinat sama digabung, kegiatan berlangsung dan berikutnya dipisahkan', () => {
  const groups = maps.groupMarkers([{ id: 'a', nama: 'A', latitude: -7, longitude: 110 },
    { id: 'b', nama: 'B', latitude: -7, longitude: 110 }, { id: 'c', nama: 'C' }]);
  assert.equal(groups.length, 1);
  assert.deepEqual(groups[0].lngLat, [110, -7]);
  const row = (sesiId, state, startAt, endAt, lokasiId = 'a') => ({ sesiId, lokasiId, status: state, startAt, endAt });
  const found = maps.labSchedule([row('lewat', 'BELUM_DIBUKA', 0, 5), row('nanti', 'BELUM_DIBUKA', 50, 60),
    row('dekat', 'BELUM_DIBUKA', 20, 30), row('buka', 'DIBUKA', 0, 15), row('lain', 'DIBUKA', 0, 15, 'b')], 'a', 10);
  assert.deepEqual(found.current.map(item => item.sesiId), ['buka']);
  assert.equal(found.next.sesiId, 'dekat');
  assert.deepEqual(maps.initialView([], [1, 2]), { center: [1, 2], zoom: 16 });
  assert.deepEqual(maps.initialView([[110, -7]], [1, 2]), { center: [110, -7], zoom: 16 });
  assert.deepEqual(maps.initialView([[110, -7], [110.01, -7.02]], [1, 2]).bounds, [110, -7.02, 110.01, -7]);
});

test('Validasi pendaftaran', () => {
  const good = { nama: 'Ana', nim: '00000000000001', email: 'ana@x.id', password: 'rahasia', konfirmasi: 'rahasia' };
  assert.deepEqual(validation.registrationErrors(good), {});
  const bad = validation.registrationErrors({ nama: ' ', nim: '0000000000001', email: 'ana', password: '123', konfirmasi: '124' });
  assert.deepEqual(Object.keys(bad).sort(), ['email', 'konfirmasi', 'nama', 'nim', 'password']);
});

test('Batas periode dashboard mengikuti Asia/Jakarta', () => {
  const day = periodWib('day', '2026-03-01');
  assert.equal(day.start, Date.parse('2026-02-28T17:00:00Z'));
  assert.equal(day.end, Date.parse('2026-03-01T17:00:00Z'));
  // 1 Maret 2026 hari Minggu: minggu berjalan dimulai Senin 23 Februari.
  assert.deepEqual([periodWib('week', '2026-03-01').from, periodWib('week', '2026-03-01').to], ['2026-02-23', '2026-03-01']);
  assert.equal(periodWib('week', '2026-03-02').from, '2026-03-02');
  assert.deepEqual([periodWib('month', '2026-12-15').from, periodWib('month', '2026-12-15').to], ['2026-12-01', '2026-12-31']);
  assert.equal(periodWib('month', '2026-12-15').end, Date.parse('2026-12-31T17:00:00Z'));
  assert.equal(periodWib('day', '2026-02-30'), null);
  assert.equal(periodWib('year', '2026-03-01'), null);
  assert.equal(todayWibKey(Date.parse('2026-03-01T17:00:00Z')), '2026-03-02');
});

test('AI hanya pendukung: kegagalan Gemini jatuh ke model lokal dan tidak pernah melempar', async () => {
  const text = 'Saya sakit demam sehingga tidak bisa hadir.';
  const reply = answer => async () => Response.json({ candidates: [{ content: { parts: [{ text: JSON.stringify(answer) }] } }] });
  const config = request => ({ provider: 'gemini', apiKey: 'uji', model: 'model-uji', request });
  const good = await analyzeReason(text, config(reply({ kategori: 'Sakit', sentimen: 'negatif' })));
  assert.deepEqual([good.penyedia, good.kategori, good.sentimen], ['gemini', 'Sakit', 'negatif']);
  assert.ok(CATEGORIES.includes(good.kategori));
  const failures = [reply({ kategori: 'Liburan', sentimen: 'negatif' }), async () => { throw new Error('putus'); },
    async () => new Response('{}', { status: 429 }), async () => new Response('bukan json')];
  for (const request of failures) {
    const result = await analyzeReason(text, config(request));
    assert.equal(result.penyedia, 'lokal');
    assert.equal(result.kategori, null);
    assert.match(result.keterangan, /Gemini tidak tersedia/);
  }
  assert.equal((await analyzeReason(text, { provider: 'gemini', model: 'x' })).penyedia, 'lokal');
  const local = await analyzeReason(text, { provider: 'local', model: 'x' });
  assert.equal(local.status, 'selesai');
  assert.equal(local.kategori, null);
  assert.equal((await analyzeReason('qzxqzxqzx', { provider: 'local', model: 'x' })).status, 'tidak-tersedia');
});

test('Teks izin disamarkan sebelum dikirim ke Gemini; model lokal tetap di backend', async () => {
  const text = 'Saya Budi Santoso (24060124140001), hubungi 0812-3456-7890 atau budi@contoh.test, lihat https://contoh.test/surat.';
  assert.equal(redact(text, ['Budi Santoso']),
    'Saya [nama] [nama] ([nomor]), hubungi [nomor] atau [email] lihat [tautan]');
  assert.equal(redact('Budidaya ikan pada tanggal 3 dan 4', ['Budi']), 'Budidaya ikan pada tanggal 3 dan 4');
  let sent = '';
  const request = async (url, options) => {
    sent = options.body;
    return Response.json({ candidates: [{ content: { parts: [{ text: JSON.stringify({ kategori: 'Lainnya', sentimen: 'netral' }) }] } }] });
  };
  await analyzeReason(text, { provider: 'gemini', apiKey: 'uji', model: 'model-uji', request, names: ['Budi Santoso'] });
  assert.doesNotMatch(sent, /Budi|Santoso|24060124140001|0812|contoh\.test/);
});
