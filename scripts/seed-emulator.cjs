// Data demo untuk emulator lokal demo-labpresensi. Tidak pernah menyentuh proyek Firebase asli.
//   node scripts/seed-emulator.cjs seed [file.csv] [opsi]   akun, mata kuliah, lab, kelas A-E, penyelenggaraan
//   node scripts/seed-emulator.cjs late [A..E]              sesi baru yang jam mulainya sudah lewat toleransi
//   node scripts/seed-emulator.cjs verify [file.csv] [opsi] coba masuk dengan semua akun hasil seed
// Opsi: --asprak=5 --praktikan=40 (hanya tanpa CSV), --belum-diplot=2 (tiap kelas akademik), --tanpa-kelas=5
// Aman diulang: data yang sudah ada tidak ditimpa, password lama tidak diganti, tidak ada yang dihapus.
// Port lain: FIREBASE_AUTH_EMULATOR_HOST dan FIRESTORE_EMULATOR_HOST (harus 127.0.0.1).
const { project, validNim, withEmulator, ensureAccount, createIfMissing, parseArgs, inChunks, FieldValue, Timestamp } = require('./lib/emulator.cjs');
const { CLASSES, courses, csvStaff, readCsv } = require('./lib/seedData.cjs');

const SYNTHETIC_PASSWORD = 'demo-labpresensi';
const area = { latitude: -7.0505, longitude: 110.4403, radiusMeters: 50, gracePeriodMinutes: 10 };
const labNames = { 'lab-demo': 'Lab Komputer Demo', 'lab-basis-data': 'Lab Basis Data Demo' };
const synthetic = (prefix, number) => prefix + String(number).padStart(14 - prefix.length, '0');
const count = (value, fallback) => {
  const number = value === undefined ? fallback : Number(value);
  if (!Number.isInteger(number) || number < 0 || number > 500) throw new Error('Jumlah harus bilangan bulat 0 sampai 500.');
  return number;
};

function syntheticAccounts(options) {
  const person = (email, nama, role, nim = null, kelas = null) => ({ email, nama, role, nim, kelas, password: SYNTHETIC_PASSWORD });
  const asprak = Math.max(CLASSES.length, count(options.asprak, CLASSES.length));
  return [
    ...[1, 2, 3].map(n => person(`aslab${n}@demo.test`, 'Aslab Demo ' + n, 'aslab')),
    ...Array.from({ length: asprak }, (_, i) => person(`asprak${i + 1}@demo.test`, 'Asprak Demo ' + (i + 1), 'asprak')),
    ...Array.from({ length: count(options.praktikan, 40) }, (_, i) => person(`praktikan${i + 1}@demo.test`,
      'Praktikan Demo ' + (i + 1), 'praktikan', synthetic('2406999', i + 1), CLASSES[i % CLASSES.length])),
  ];
}

function plan(file, options) {
  const base = file ? readCsv(file) : syntheticAccounts(options);
  // Mahasiswa terdaftar tetapi belum diplot ke praktikum, untuk mencoba penambahan satuan dan impor.
  const waiting = (email, nama, nim, kelas) => ({ email, nama, role: 'praktikan', nim, kelas, password: SYNTHETIC_PASSWORD, waiting: true });
  const perClass = count(options['belum-diplot'], 2);
  const loose = [
    ...CLASSES.flatMap((letter, index) => Array.from({ length: perClass }, (_, i) => waiting(
      `belumdiplot-${letter.toLowerCase()}${i + 1}@demo.test`, `Belum Diplot ${letter}${i + 1}`,
      synthetic('2406997', index * 1000 + i + 1), letter))),
    ...Array.from({ length: count(options['tanpa-kelas'], 5) }, (_, i) => waiting(
      `tanpakelas${i + 1}@demo.test`, 'Mahasiswa Tanpa Kelas ' + (i + 1), synthetic('2406998', i + 1), null)),
  ];
  const staff = file ? csvStaff : { aslab: ['aslab1@demo.test', 'aslab2@demo.test'],
    asprak: Object.fromEntries(CLASSES.map((letter, i) => [letter, `asprak${i + 1}@demo.test`])) };
  return { accounts: [...base, ...loose], staff };
}

async function seed(file, options) {
  const { accounts, staff } = plan(file, options);
  return withEmulator(async ({ auth, db }) => {
    const people = await inChunks(accounts, 10, async row => ({ ...row, ...await ensureAccount(auth, db, row) }));
    const ok = people.filter(row => !row.conflict);
    const byEmail = email => {
      const found = ok.find(row => row.email === email);
      if (!found) throw new Error('Akun ' + email + ' tidak tersedia. Periksa konflik di atas atau jalankan migrasi peran.');
      return found;
    };
    for (const row of people.filter(item => item.conflict)) console.log('Dilewati ' + row.email + ': ' + row.conflict);

    await inChunks(ok.filter(row => row.kelas), 20, async row => db.runTransaction(async tx => {
      const ref = db.doc('users/' + row.uid);
      if (!(await tx.get(ref)).get('kelasAkademik')) tx.update(ref, { kelasAkademik: row.kelas, kelasAkademikOleh: 'seeder' });
    }));

    let created = 0;
    const make = async (path, data) => { if (await createIfMissing(db.doc(path), data)) created += 1; };
    for (const [praktikum, course] of Object.entries(courses)) {
      const aslab = byEmail(staff.aslab[course.aslab]);
      await make('mataKuliah/' + praktikum, { nama: praktikum });
      await make('lingkupAslab/' + aslab.uid, { praktikum: [praktikum] });
      await make('lokasiPraktikum/' + course.lab, { nama: labNames[course.lab], praktikum, archived: false, ...area });
      for (const letter of course.kelas) {
        const enrolled = ok.filter(row => row.role === 'praktikan' && row.kelas === letter && !row.waiting);
        await make('kelas/kelas-' + letter, { id: 'kelas-' + letter, nama: 'IF-' + letter, praktikum,
          lokasiId: course.lab, asistenId: byEmail(staff.asprak[letter]).uid, pesertaUids: enrolled.map(row => row.uid),
          createdBy: aslab.uid, createdAt: new Date().toISOString() });
      }
      await make('penyelenggaraan/' + praktikum, { praktikum, periode: 'Demo', aktif: true,
        pemetaanKelas: Object.fromEntries(course.kelas.map(letter => [letter, 'kelas-' + letter])),
        updatedBy: aslab.uid, updatedAt: FieldValue.serverTimestamp() });
    }

    console.log(`Akun diproses ${people.length}: Auth baru ${people.filter(r => r.authCreated).length}, `
      + `profil baru ${people.filter(r => r.profileCreated).length}, konflik ${people.length - ok.length}.`);
    console.log(`Dokumen pendukung baru: ${created}.`);
    for (const letter of CLASSES) {
      const kelas = await db.doc('kelas/kelas-' + letter).get();
      console.log(`IF-${letter} (${kelas.get('praktikum')}): ${kelas.get('pesertaUids').length} praktikan`);
    }
    for (const row of people.filter(r => r.padded && r.authCreated)) console.log('Password diperpanjang: ' + row.email);
    if (!file) console.log('Password akun sintetis: ' + SYNTHETIC_PASSWORD);
  });
}

// Jam mulai 20 menit lalu dengan toleransi 10 menit: presensi apa pun sekarang terhitung terlambat.
async function late(letters) {
  return withEmulator(async ({ auth, db }) => {
    for (const letter of letters) {
      const kelas = await db.doc('kelas/kelas-' + letter).get();
      if (!kelas.exists || !kelas.get('lokasiId') || !kelas.get('asistenId')) {
        throw new Error(`Kelas ${letter} belum lengkap. Jalankan seed atau migrasi dahulu.`);
      }
      const lab = await db.doc('lokasiPraktikum/' + kelas.get('lokasiId')).get();
      const grace = lab.get('gracePeriodMinutes') ?? area.gracePeriodMinutes;
      const start = Math.floor((Date.now() - (grace + 10) * 60_000) / 60_000) * 60_000;
      const end = start + 2 * 3_600_000;
      const wib = ms => new Date(ms + 7 * 3_600_000).toISOString();
      const id = 'terlambat-' + letter + '-' + Date.now();
      await db.doc('sesi/' + id).set({ id, kelasId: kelas.id, kelasNama: kelas.get('nama'), praktikum: kelas.get('praktikum'),
        lab: lab.get('nama'), lokasiId: lab.id, tanggal: wib(start).slice(0, 10), jamMulai: wib(start).slice(11, 16),
        jamSelesai: wib(end).slice(11, 16), startAt: Timestamp.fromMillis(start), endAt: Timestamp.fromMillis(end),
        asistenId: kelas.get('asistenId'), status: 'BELUM_DIBUKA', openedAt: null, closedAt: null,
        createdAt: new Date().toISOString() });
      const asprak = await auth.getUser(kelas.get('asistenId'));
      console.log(`Sesi terlambat ${kelas.get('nama')}: ${wib(start).slice(11, 16)}-${wib(end).slice(11, 16)} WIB, Asprak ${asprak.email}`);
    }
  });
}

// Memakai REST seperti SDK klien, lalu membaca profil dengan token pengguna sehingga Rules ikut teruji.
async function verify(file, options) {
  const { accounts } = plan(file, options);
  const failures = [];
  await inChunks(accounts, 20, async row => {
    const login = await fetch('http://' + process.env.FIREBASE_AUTH_EMULATOR_HOST +
      '/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=demo', { method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: row.email, password: row.password, returnSecureToken: true }) });
    if (!login.ok) { failures.push(row.email + ': gagal masuk'); return; }
    const { idToken, localId } = await login.json();
    const profile = await fetch('http://' + process.env.FIRESTORE_EMULATOR_HOST + '/v1/projects/' + project +
      '/databases/(default)/documents/users/' + localId, { headers: { Authorization: 'Bearer ' + idToken } });
    const fields = profile.ok ? (await profile.json()).fields : undefined;
    if (fields?.role?.stringValue !== row.role) failures.push(row.email + ': profil tidak terbaca atau peran berbeda');
    else if (row.nim && validNim(row.nim) && fields.nim?.stringValue !== row.nim) failures.push(row.email + ': NIM berbeda');
  });
  console.log('Berhasil masuk dan membaca profil: ' + (accounts.length - failures.length) + '/' + accounts.length);
  if (failures.length) throw new Error(failures.join('\n'));
}

async function main() {
  const { positional: [command, argument], options } = parseArgs(process.argv.slice(2));
  if (command === 'seed') return seed(argument, options);
  if (command === 'verify') return verify(argument, options);
  if (command === 'late') return late(argument ? [argument.toUpperCase()] : CLASSES);
  throw new Error('Perintah: seed [csv] | late [A..E] | verify [csv]');
}

main().catch(error => { console.error(error.message); process.exitCode = 1; });
