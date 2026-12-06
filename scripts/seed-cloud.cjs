// Seeder awal untuk proyek Firebase asli. Tanpa --terapkan hanya melakukan simulasi dan tidak menulis apa pun.
//   node scripts/seed-cloud.cjs <seeder.csv> --auth-export=<auth.json>          simulasi akun saja, tanpa kredensial
//   node scripts/seed-cloud.cjs <seeder.csv>                                    simulasi lengkap (perlu kredensial)
//   node scripts/seed-cloud.cjs <seeder.csv> --terapkan --konfirmasi=labpresensi
// Kredensial: GOOGLE_APPLICATION_CREDENTIALS menunjuk berkas service account proyek labpresensi,
// disimpan di luar repository. Opsi: --tanpa-struktur (hanya akun), --rinci (daftar email).
// Aman diulang: tidak ada akun, password, profil, kelas, atau dokumen yang ditimpa atau dihapus.
// Tidak membuat sesi, presensi, izin, tagihan, transaksi, atau akun sintetis.
const fs = require('node:fs');
const { load, validNim, ensureAccount, createIfMissing, parseArgs, inChunks, FieldValue } = require('./lib/data.cjs');
const { CLASSES, courses, csvStaff, readCsv } = require('./lib/seedData.cjs');
const { migrate } = require('./migrate-roles.cjs');

const PROJECT = 'labpresensi';
const OLD_ROLE = { 'ASISTEN LAB': 'aslab', ASISTEN: 'asprak', PRAKTIKAN: 'praktikan' };
const nameKey = value => String(value ?? '').trim().replace(/\s+/g, ' ').toLowerCase();
const tally = (rows, key) => rows.reduce((total, row) => ({ ...total, [key(row)]: (total[key(row)] ?? 0) + 1 }), {});

function checkCsv(accounts) {
  const problems = [];
  for (const [field, label] of [['email', 'Email'], ['nim', 'NIM']]) {
    const seen = tally(accounts.filter(row => row[field]), row => row[field].toLowerCase());
    for (const [value, total] of Object.entries(seen)) if (total > 1) problems.push(`${label} ganda di CSV: ${value}`);
  }
  for (const row of accounts.filter(item => item.role === 'praktikan')) {
    if (!row.nim || !validNim(row.nim)) problems.push('Praktikan dengan NIM tidak valid: ' + row.email);
  }
  return problems;
}

function describeCsv(accounts, problems) {
  console.log('CSV: ' + accounts.length + ' akun', tally(accounts, row => row.role));
  console.log('Kelas akademik praktikan:', tally(accounts.filter(row => row.role === 'praktikan'), row => row.kelas ?? 'tanpa kelas'));
  console.log(`Password CSV: ${accounts.filter(row => row.short).length} lebih pendek dari 8 karakter, `
    + `${accounts.filter(row => row.padded).length} diperpanjang menjadi 6.`);
  console.log('Masalah CSV:', problems.length);
  for (const line of problems) console.log('  ' + line);
}

function simulateAuthOnly(accounts, file) {
  const existing = new Set(JSON.parse(fs.readFileSync(file, 'utf8')).users.map(row => String(row.email ?? '').toLowerCase()));
  const found = accounts.filter(row => existing.has(row.email.toLowerCase()));
  console.log(`\nAuthentication: ${existing.size} akun ada. Dari CSV: ${found.length} sudah ada, `
    + `${accounts.length - found.length} akan dibuat. Akun lain di luar CSV: ${existing.size - found.length} (dipertahankan).`);
  console.log('Firestore belum diperiksa: jalankan lagi dengan GOOGLE_APPLICATION_CREDENTIALS.');
}

function connect() {
  const file = process.env.GOOGLE_APPLICATION_CREDENTIALS;
  if (!file) throw new Error('Atur GOOGLE_APPLICATION_CREDENTIALS, atau gunakan --auth-export untuk simulasi akun saja.');
  const key = JSON.parse(fs.readFileSync(file, 'utf8'));
  if (key.project_id !== PROJECT) throw new Error(`Kredensial milik proyek "${key.project_id}", bukan ${PROJECT}.`);
  for (const name of ['FIRESTORE_EMULATOR_HOST', 'FIREBASE_AUTH_EMULATOR_HOST']) {
    if (process.env[name]) throw new Error(name + ' masih diatur. Buka terminal baru tanpa variabel emulator.');
  }
  const { initializeApp, cert, deleteApp } = load('firebase-admin/app');
  const { getAuth } = load('firebase-admin/auth');
  const { getFirestore } = load('firebase-admin/firestore');
  const app = initializeApp({ credential: cert(key), projectId: PROJECT });
  return { auth: getAuth(app), db: getFirestore(app), close: () => deleteApp(app) };
}

async function listUsers(auth) {
  const users = [];
  let token;
  do {
    const page = await auth.listUsers(1000, token);
    users.push(...page.users);
    token = page.pageToken;
  } while (token);
  return users;
}

/** Membaca keadaan sekarang lalu menyusun daftar yang akan dibuat. Tidak menulis. */
async function inspect({ auth, db }, accounts, structure) {
  const read = async name => (await db.collection(name).get()).docs;
  const [users, profiles, claims, classes, labs, catalog, offerings, scopes] = [await listUsers(auth),
    ...await Promise.all(['users', 'nim', 'kelas', 'lokasiPraktikum', 'mataKuliah', 'penyelenggaraan', 'lingkupAslab'].map(read))];
  const byEmail = new Map(users.map(row => [String(row.email ?? '').toLowerCase(), row]));
  const profileOf = new Map(profiles.map(row => [row.id, row]));
  const claimedBy = new Map(claims.map(row => [row.id, row.get('uid')]));
  const nimHolder = new Map(profiles.filter(row => row.get('nim')).map(row => [row.get('nim'), row.id]));

  const people = accounts.map(row => {
    const user = byEmail.get(row.email.toLowerCase());
    const profile = user && profileOf.get(user.uid);
    const stored = profile?.get('role');
    const owner = row.nim ? claimedBy.get(row.nim) ?? nimHolder.get(row.nim) : undefined;
    let conflict = null;
    if (stored && (OLD_ROLE[stored] ?? stored) !== row.role) conflict = `peran tersimpan "${stored}", CSV "${row.role}"`;
    else if (owner && owner !== user?.uid) conflict = 'NIM sudah dipakai akun lain';
    else if (profile?.get('nim') && row.nim && profile.get('nim') !== row.nim) conflict = 'NIM tersimpan berbeda dari CSV';
    return { ...row, uid: user?.uid ?? null, authExists: Boolean(user), profileExists: Boolean(profile),
      academic: profile?.get('kelasAkademik') ?? null, conflict };
  });

  const plan = { catalog: [], labs: [], classes: [], offerings: [], scopes: [] };
  if (structure) {
    for (const [praktikum, course] of Object.entries(courses)) {
      if (!catalog.some(row => row.id === praktikum)) plan.catalog.push(praktikum);
      const lab = labs.find(row => row.get('praktikum') === praktikum && !row.get('archived'));
      if (!lab) plan.labs.push(praktikum);
      for (const letter of course.kelas) {
        const found = classes.some(row => row.get('praktikum') === praktikum && !row.get('archived')
          && nameKey(row.get('nama')) === nameKey('IF-' + letter));
        if (!found && !classes.some(row => row.id === 'kelas-' + letter)) plan.classes.push({ letter, praktikum });
      }
      if (!offerings.some(row => row.id === praktikum)) plan.offerings.push(praktikum);
      plan.scopes.push({ praktikum, email: csvStaff.aslab[course.aslab] });
    }
    const scoped = new Set(scopes.map(row => row.id));
    plan.scopes = plan.scopes.filter(row => {
      const uid = byEmail.get(row.email)?.uid;
      return !uid || !scoped.has(uid);
    });
  }

  const known = new Set(accounts.map(row => row.email.toLowerCase()));
  const outside = users.filter(row => !known.has(String(row.email ?? '').toLowerCase()));
  const history = {};
  for (const name of ['sesi', 'presensi', 'izin', 'tagihanDenda', 'transaksiPembayaran']) {
    history[name] = (await db.collection(name).count().get()).data().count;
  }
  return { users, profiles, classes, labs, people, plan, outside, history };
}

function describe(state, migration, options) {
  const { people, plan } = state;
  const ready = people.filter(row => !row.conflict);
  console.log(`\nData sekarang: ${state.users.length} akun Auth, ${state.profiles.length} profil, `
    + `${state.classes.length} kelas, ${state.labs.length} lab.`);
  console.log('Histori yang dipertahankan:', state.history);
  console.log(`\nMigrasi data lama: ${migration.changes.length} perubahan, ${migration.warnings.length} perlu perhatian.`);
  for (const line of migration.changes.slice(0, options.rinci ? undefined : 15)) console.log('  ' + line);
  for (const line of migration.warnings.slice(0, options.rinci ? undefined : 15)) console.log('  ! ' + line);
  console.log(`\nAkun dari CSV: ${ready.filter(row => !row.authExists).length} akun Auth baru, `
    + `${ready.filter(row => !row.profileExists).length} profil baru, `
    + `${ready.filter(row => row.authExists).length} sudah ada (password tidak diubah), `
    + `${ready.filter(row => row.kelas && !row.academic).length} kelas akademik diisi.`);
  console.log('Akun di luar CSV (dipertahankan): ' + state.outside.length);
  console.log('Konflik (dilewati): ' + (people.length - ready.length));
  for (const row of people.filter(item => item.conflict)) console.log(`  ${row.email}: ${row.conflict}`);
  console.log('\nStruktur baru: mata kuliah ' + (plan.catalog.join(', ') || '-')
    + '; lab tanpa koordinat untuk ' + (plan.labs.join(', ') || '-')
    + '; kelas ' + (plan.classes.map(row => `IF-${row.letter} (${row.praktikum})`).join(', ') || '-')
    + '; penyelenggaraan ' + (plan.offerings.join(', ') || '-')
    + '; lingkup Aslab ' + (plan.scopes.map(row => row.praktikum).join(', ') || '-') + '.');
}

async function apply({ auth, db }, state) {
  const migration = await migrate(db, { apply: true });
  console.log('Migrasi diterapkan: ' + migration.changes.length + ' perubahan.');
  const results = await inChunks(state.people.filter(row => !row.conflict), 10,
    async row => ({ ...row, ...await ensureAccount(auth, db, row) }));
  const ok = results.filter(row => !row.conflict);
  for (const row of results.filter(item => item.conflict)) console.log('Dilewati ' + row.email + ': ' + row.conflict);
  await inChunks(ok.filter(row => row.kelas), 20, async row => db.runTransaction(async tx => {
    const ref = db.doc('users/' + row.uid);
    if (!(await tx.get(ref)).get('kelasAkademik')) tx.update(ref, { kelasAkademik: row.kelas, kelasAkademikOleh: 'seeder' });
  }));
  console.log(`Akun: Auth baru ${results.filter(row => row.authCreated).length}, `
    + `profil baru ${results.filter(row => row.profileCreated).length}.`);

  const byEmail = email => ok.find(row => row.email.toLowerCase() === email);
  const { plan } = state;
  let created = 0;
  const make = async (path, data) => { if (await createIfMissing(db.doc(path), data)) created += 1; };
  for (const praktikum of plan.catalog) await make('mataKuliah/' + praktikum, { nama: praktikum });
  for (const row of plan.scopes) {
    const aslab = byEmail(row.email);
    if (aslab) await make('lingkupAslab/' + aslab.uid, { praktikum: [row.praktikum] });
  }
  // Koordinat lab sengaja kosong: Aslab mengisinya di aplikasi sesuai lokasi sebenarnya.
  for (const praktikum of plan.labs) {
    await make('lokasiPraktikum/' + courses[praktikum].lab,
      { nama: 'Lab ' + praktikum, praktikum, archived: false, radiusMeters: 50, gracePeriodMinutes: 10 });
  }
  const labFor = async praktikum => (await db.collection('lokasiPraktikum').where('praktikum', '==', praktikum).get())
    .docs.find(row => !row.get('archived'))?.id;
  const enrolled = new Map();
  for (const kelas of (await db.collection('kelas').get()).docs.filter(row => !row.get('archived'))) {
    for (const uid of kelas.get('pesertaUids') ?? []) {
      enrolled.set(kelas.get('praktikum'), (enrolled.get(kelas.get('praktikum')) ?? new Set()).add(uid));
    }
  }
  for (const { letter, praktikum } of plan.classes) {
    const lokasiId = await labFor(praktikum);
    if (!lokasiId) {
      console.log(`Kelas IF-${letter} dilewati: belum ada lab aktif untuk ${praktikum}.`);
      continue;
    }
    const members = ok.filter(row => row.role === 'praktikan' && row.kelas === letter
      && !enrolled.get(praktikum)?.has(row.uid)).map(row => row.uid);
    const aslab = byEmail(csvStaff.aslab[courses[praktikum].aslab]);
    await make('kelas/kelas-' + letter, { id: 'kelas-' + letter, nama: 'IF-' + letter, praktikum,
      lokasiId, asistenId: byEmail(csvStaff.asprak[letter])?.uid ?? '',
      pesertaUids: members, createdBy: aslab?.uid ?? 'seeder', createdAt: new Date().toISOString() });
  }
  for (const praktikum of plan.offerings) {
    const mapping = {};
    for (const letter of courses[praktikum].kelas) {
      if ((await db.doc('kelas/kelas-' + letter).get()).get('praktikum') === praktikum) mapping[letter] = 'kelas-' + letter;
    }
    await make('penyelenggaraan/' + praktikum, { praktikum, periode: 'Awal', aktif: true, pemetaanKelas: mapping,
      updatedBy: 'seeder', updatedAt: FieldValue.serverTimestamp() });
  }
  console.log('Dokumen struktur baru: ' + created);
  for (const letter of CLASSES) {
    const kelas = await db.doc('kelas/kelas-' + letter).get();
    if (kelas.exists) console.log(`IF-${letter} (${kelas.get('praktikum')}): ${(kelas.get('pesertaUids') ?? []).length} praktikan`);
  }
}

async function main() {
  const { positional: [file], options } = parseArgs(process.argv.slice(2));
  if (!file) throw new Error('Gunakan: node scripts/seed-cloud.cjs <seeder.csv> [opsi]');
  const accounts = readCsv(file);
  const problems = checkCsv(accounts);
  console.log('SIMULASI SEEDER untuk proyek ' + PROJECT + (options.terapkan ? ' (akan diterapkan)' : ' (tidak ada data yang ditulis)'));
  describeCsv(accounts, problems);
  if (options['auth-export']) {
    if (options.terapkan) throw new Error('--auth-export hanya untuk simulasi.');
    return simulateAuthOnly(accounts, options['auth-export']);
  }
  const context = connect();
  try {
    const structure = !options['tanpa-struktur'];
    const state = await inspect(context, accounts, structure);
    describe(state, await migrate(context.db), options);
    if (!options.terapkan) {
      console.log('\nTidak ada data yang ditulis. Untuk menerapkan: --terapkan --konfirmasi=' + PROJECT);
      return;
    }
    if (options.konfirmasi !== PROJECT) throw new Error('Tambahkan --konfirmasi=' + PROJECT + ' setelah memeriksa simulasi.');
    if (problems.length) throw new Error('Perbaiki masalah CSV sebelum menerapkan.');
    console.log('\nMENERAPKAN ke proyek ' + PROJECT);
    await apply(context, state);
  } finally {
    await context.close();
  }
}

module.exports = { checkCsv, inspect, apply };

if (require.main === module) main().catch(error => { console.error(error.message); process.exitCode = 1; });
