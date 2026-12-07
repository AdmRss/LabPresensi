// Integrasi fitur akhir pada emulator auth,firestore,functions (proyek demo-labpresensi).
// Jalankan sesudah "npm --prefix functions run build". Data uji memakai mata kuliah unik per proses.
const { assert, fs, lab, run, password, pass, ok, client, observe, seedEmulator, register, provision,
  createUserWithEmailAndPassword, close } = require('./lib/appClient.cjs');
const { withEmulator } = require('./lib/emulator.cjs');
const { migrate } = require('./migrate-roles.cjs');

const course = 'Final ' + run;
const nim = n => String(parseInt(run, 16)).padStart(12, '0') + String(n).padStart(2, '0');
const denied = promise => assert.rejects(promise, { code: 'permission-denied' });
const reason = 'Saya sakit demam sehingga tidak bisa hadir.';

async function until(read, accepts, label) {
  const deadline = Date.now() + 30_000;
  for (;;) {
    const value = await read();
    if (accepts(value)) return value;
    if (Date.now() > deadline) throw new Error('Tidak tercapai dalam 30 detik: ' + label);
    await new Promise(resolve => setTimeout(resolve, 300));
  }
}
const first = (subscribe, accepts = () => true) => observe(subscribe, accepts);

async function registration() {
  const one = client(), two = client();
  const attempt = (c, name) => c.account.registerAccount({ nama: name, nim: nim(90), email: name + run + '@example.test',
    password, konfirmasi: password });
  const results = await Promise.all([attempt(one, 'BalapSatu'), attempt(two, 'BalapDua')]);
  assert.equal(results.filter(row => row.ok).length, 1, JSON.stringify(results));
  const lost = results.findIndex(row => !row.ok);
  assert.equal(results[lost].code, 'NIM_TAKEN', JSON.stringify(results[lost]));
  const loser = client();
  assert.equal((await loser.account.loginAccount({ email: ['BalapSatu', 'BalapDua'][lost] + run + '@example.test', password })).ok
    && Boolean(loser.auth.currentUser), false, 'Akun yang gagal mengklaim NIM harus dihapus.');
  pass('NIM sama yang didaftarkan bersamaan hanya menghasilkan satu akun; akun gagal tidak tersisa');

  const winner = results[1 - lost].data;
  const duplicate = client();
  const taken = await duplicate.account.registerAccount({ nama: 'Email Ganda', nim: nim(91), email: winner.email, password, konfirmasi: password });
  assert.equal(taken.code, 'auth/email-already-in-use');
  assert.equal((await duplicate.account.registerAccount({ nama: 'Beda', nim: nim(92), email: 'beda' + run + '@example.test',
    password, konfirmasi: password + 'x' })).code, 'INVALID_INPUT');
  assert.equal(duplicate.auth.currentUser, null);
  pass('Email ganda dan konfirmasi password berbeda ditolak tanpa membuat akun');

  const own = [one, two][1 - lost];
  const ref = fs.doc(own.db, 'users', winner.uid);
  for (const patch of [{ role: 'aslab' }, { nim: nim(93) }, { kelasAkademik: 'A' }, { email: 'x@example.test' }]) {
    await denied(fs.updateDoc(ref, patch));
  }
  await denied(fs.setDoc(fs.doc(own.db, 'nim', nim(94)), { uid: winner.uid, createdAt: fs.serverTimestamp() }));
  const bare = client();
  const { user } = await createUserWithEmailAndPassword(bare.auth, 'curang' + run + '@example.test', password);
  const profile = { uid: user.uid, nama: 'Curang', email: user.email, role: 'praktikan', nim: nim(95), createdAt: new Date().toISOString() };
  // Profil tanpa klaim NIM, dengan bidang tambahan, atau dengan NIM milik orang lain ditolak.
  await denied(fs.setDoc(fs.doc(bare.db, 'users', user.uid), profile));
  for (const change of [{ kelasAkademik: 'A' }, { nim: nim(90) }]) {
    const batch = fs.writeBatch(bare.db);
    batch.set(fs.doc(bare.db, 'users', user.uid), { ...profile, ...change });
    batch.set(fs.doc(bare.db, 'nim', change.nim ?? profile.nim), { uid: user.uid, createdAt: fs.serverTimestamp() });
    await denied(batch.commit());
  }
  pass('Mahasiswa tidak dapat mengubah peran, NIM, email, kelas akademik, atau mengklaim identitas lain');
}

async function main() {
  fs.setLogLevel('silent');
  await registration();

  const head = client(), otherHead = client(), aspro = client(), spare = client();
  const aslab = await provision(head, 'AslabF', 'aslab');
  const stranger = await provision(otherHead, 'AslabLain', 'aslab');
  const asprak = await provision(aspro, 'AsprakF', 'asprak');
  const asprak2 = await provision(spare, 'AsprakG', 'asprak');
  await seedEmulator('lingkupAslab', aslab.uid, { praktikum: [course] });
  await seedEmulator('lingkupAslab', stranger.uid, { praktikum: ['Lain ' + run] });
  const students = [];
  for (let n = 1; n <= 4; n += 1) {
    const c = client();
    students.push({ c, user: await register(c, 'Mhs' + n, nim(n)) });
  }
  const [s1, s2, s3, s4] = students;

  // Praktikan yang baru mendaftar belum memperoleh akses praktikum apa pun.
  assert.deepEqual(await first((next, fail) => s4.c.attendance.subscribeToStudentSessions(s4.user.uid, () => {}, fail, () => {}, next)), []);
  await denied(fs.getDocsFromServer(fs.query(fs.collection(s4.c.db, 'users'), fs.where('role', '==', 'praktikan'))));
  await denied(fs.getDocFromServer(fs.doc(s4.c.db, 'users', s1.user.uid)));
  await denied(fs.getDocFromServer(fs.doc(s4.c.db, 'lingkupAslab', aslab.uid)));
  await denied(fs.setDoc(fs.doc(s4.c.db, 'penyelenggaraan', course),
    { praktikum: course, periode: 'x', aktif: true, pemetaanKelas: {}, updatedBy: s4.user.uid, updatedAt: fs.serverTimestamp() }));
  await denied(fs.setDoc(fs.doc(s4.c.db, 'kelas', 'palsu-' + run), { praktikum: course, pesertaUids: [s4.user.uid] }));
  assert.equal(ok(await s4.c.manage.enrollStudents([{ praktikanUid: s4.user.uid, kelasId: 'x' }]))[0].status, 'blocked');
  assert.equal((await s4.c.manage.getDashboard('day', '2031-03-01')).ok, false);
  pass('Pendaftaran saja tidak memberi akses: tanpa kelas, tanpa data orang lain, tanpa administrasi');

  for (const [ref, data] of [[fs.doc(head.db, 'lingkupAslab', aslab.uid), { praktikum: [course, 'Tambahan'] }],
    [fs.doc(head.db, 'mataKuliah', 'Tambahan ' + run), { nama: 'Tambahan' }]]) await denied(fs.setDoc(ref, data));
  assert.equal((await otherHead.manage.saveOffering({ praktikum: course, periode: 'x', aktif: true, pemetaanKelas: {} })).ok, false);
  assert.equal((await aspro.manage.saveOffering({ praktikum: course, periode: 'x', aktif: true, pemetaanKelas: {} })).ok, false);
  ok(await head.manage.saveOffering({ praktikum: course, periode: 'Uji ' + run, aktif: true, pemetaanKelas: {} }));
  const labId = 'lab-f-' + run;
  ok(await head.manage.saveLab(undefined, { nama: 'Lab Final ' + run, praktikum: course, ...lab, gracePeriodMinutes: 10 }));
  const labs = await first((next, fail) => head.classes.subscribeLocations(next, fail), rows => rows.some(row => row.praktikum === course));
  const created = labs.find(row => row.praktikum === course);
  assert.equal(created.nama, 'Lab Final ' + run);
  await seedEmulator('lokasiPraktikum', labId, { nama: 'Lab Peta ' + run, praktikum: course, ...lab, gracePeriodMinutes: 10, buildingCode: 'E' });
  ok(await head.manage.saveLab(labId, { nama: 'Lab Peta ' + run, praktikum: course }));
  const edited = (await fs.getDocFromServer(fs.doc(head.db, 'lokasiPraktikum', labId))).data();
  assert.deepEqual([edited.buildingCode, edited.latitude, edited.radiusMeters], ['E', undefined, undefined]);
  ok(await head.manage.saveLab(labId, { nama: 'Lab Peta ' + run, praktikum: course, ...lab, gracePeriodMinutes: 10 }));
  const make = async nama => ok(await head.manage.manageClass({ action: 'createClass', praktikum: course, nama, lokasiId: labId })).id;
  const kA = await make('IF-A'), kB = await make('IF-B');
  const mapping = { A: kA, B: kB };
  ok(await head.manage.saveOffering({ praktikum: course, periode: 'Uji ' + run, aktif: true, pemetaanKelas: mapping }));

  // Impor lab: baris salah dilewati, baris belum lengkap menunggu persetujuan, impor ulang tidak menggandakan.
  const labRules = head.load('src/features/aslab/importRows');
  const names = ['Impor Satu ' + run, 'Impor Dua ' + run, 'Impor Salah ' + run];
  const labTable = head.load('src/features/aslab/csv').readTable('nama,praktikum,latitude,longitude,radiusMeters,gracePeriodMinutes\n'
    + `${names[0]},${course},-7.05,110.44,25,15\n${names[1]},${course},,,,\n${names[2]},Lain ${run},-7.05,110.44,25,15\n`,
  labRules.LAB_COLUMNS);
  const labDrafts = labTable.rows.map((row, index) => ({ id: index + 1, line: row.line, values: row.values }));
  const labRows = existingNames => labRules.evaluateLabs(labDrafts, { courses: [course], existingNames });
  const firstImport = labRows([]);
  assert.deepEqual(firstImport.map(row => row.status), ['siap', 'tinjau', 'masalah']);
  assert.deepEqual(await head.manage.commitLabs(firstImport), { success: 1, failed: [] });
  const imported = await first((next, fail) => head.classes.subscribeLocations(next, fail),
    rows => rows.some(row => row.nama === names[0]));
  assert.deepEqual(imported.filter(row => names.includes(row.nama)).map(row => row.nama), [names[0]]);
  const repeated = labRows(imported.map(row => row.nama));
  assert.equal(repeated[0].status, 'sudah');
  assert.deepEqual(await head.manage.commitLabs(repeated), { success: 0, failed: [] });
  await withEmulator(({ db }) => db.doc('lokasiPraktikum/' + imported.find(row => row.nama === names[0]).id).delete());
  pass('Aslab mengelola penyelenggaraan, lab, kelas dan pemetaan dalam lingkupnya; lingkup tidak dapat diperluas sendiri');

  // Satu profil rusak di basis data tidak boleh menjatuhkan daftar pengguna Aslab.
  await seedEmulator('users', 'rusak-' + run, { role: 'praktikan' });
  const listed = await first((next, fail) => head.manage.subscribeUsers('praktikan', next, fail),
    rows => students.every(row => rows.some(item => item.uid === row.user.uid)));
  assert.equal(listed.some(row => row.uid === 'rusak-' + run), false);
  await seedEmulator('lokasiPraktikum', 'rusak-' + run, { praktikum: course });
  const shownLabs = await first((next, fail) => head.classes.subscribeLocations(next, fail),
    rows => rows.some(row => row.id === labId));
  assert.equal(shownLabs.some(row => row.id === 'rusak-' + run), false);
  await withEmulator(({ db }) => Promise.all(['users', 'lokasiPraktikum'].map(name => db.doc(name + '/rusak-' + run).delete())));

  const rules = head.load('src/features/aslab/importRows');
  const { readTable } = head.load('src/features/aslab/csv');
  const people = async (ready = () => true) => ({
    students: await first((next, fail) => head.manage.subscribeUsers('praktikan', next, fail),
      rows => students.every(row => rows.some(item => item.uid === row.user.uid))),
    asprak: await first((next, fail) => head.manage.subscribeUsers('asprak', next, fail)),
    classes: await first((next, fail) => head.manage.subscribeManagedClasses([course], next, fail),
      rows => rows.length === 2 && ready(rows)),
  });
  const text = `nim,nama,kelas\n${nim(1)},Mhs1,A\n${nim(2)},Mhs2,B\n${nim(3)},Nama Berbeda,A\n${nim(77)},Belum,A\n123,Salah,A\n`;
  const table = readTable(text, rules.PRAKTIKAN_COLUMNS);
  const drafts = table.rows.map((row, index) => ({ id: index + 1, line: row.line, values: row.values }));
  const evaluate = async (list, ready) => {
    const data = await people(ready);
    return rules.evaluateEnrollment(list, { students: data.students, classes: data.classes, mapping, staffNims: new Set() });
  };
  const preview = await evaluate(drafts);
  assert.deepEqual(preview.map(row => row.status), ['siap', 'siap', 'tinjau', 'belum-terdaftar', 'masalah']);
  const usersBefore = (await people()).students.length;
  const committed = await head.manage.commitEnrollment(preview, true);
  assert.deepEqual([committed.success, committed.failed], [2, []]);
  await first((next, fail) => s1.c.attendance.subscribeToStudentSessions(s1.user.uid, () => {}, fail, () => {}, next),
    rows => rows.some(row => row.id === kA));
  const profile = async uid => (await fs.getDocFromServer(fs.doc(head.db, 'users', uid))).data();
  assert.deepEqual([(await profile(s1.user.uid)).kelasAkademik, (await profile(s2.user.uid)).kelasAkademik,
    (await profile(s3.user.uid)).kelasAkademik], ['A', 'B', undefined]);
  assert.deepEqual([(await profile(s1.user.uid)).nama, (await profile(s1.user.uid)).role], ['Mhs1', 'praktikan']);
  const again = await evaluate(drafts, rows => rows.reduce((total, row) => total + row.pesertaUids.length, 0) === 2);
  assert.deepEqual(again.slice(0, 2).map(row => row.status), ['sudah', 'sudah']);
  assert.deepEqual(await head.manage.commitEnrollment(again, true), { success: 0, failed: [], note: undefined });
  assert.equal((await people()).students.length, usersBefore);
  pass('Impor CSV memakai pemetaan, melewati baris bermasalah, tidak membuat akun, dan aman diimpor ulang');

  const mixed = ok(await head.manage.enrollStudents([
    { praktikanUid: s1.user.uid, kelasId: kA }, { praktikanUid: s1.user.uid, kelasId: kB },
    { praktikanUid: asprak.uid, kelasId: kB }, { praktikanUid: 'tidak-ada', kelasId: kB },
    { praktikanUid: s3.user.uid, kelasId: kB }, { praktikanUid: s4.user.uid, kelasId: kB },
  ]));
  const outcome = (uid, kelasId) => mixed.find(row => row.praktikanUid === uid && row.kelasId === kelasId).status;
  assert.deepEqual([outcome(s1.user.uid, kA), outcome(s1.user.uid, kB), outcome(asprak.uid, kB), outcome('tidak-ada', kB),
    outcome(s3.user.uid, kB), outcome(s4.user.uid, kB)], ['already', 'conflict', 'invalid', 'invalid', 'added', 'added']);
  assert.equal(ok(await otherHead.manage.enrollStudents([{ praktikanUid: s4.user.uid, kelasId: kA }]))[0].status, 'blocked');
  assert.equal(ok(await aspro.manage.enrollStudents([{ praktikanUid: s4.user.uid, kelasId: kA }]))[0].status, 'blocked');
  const parallel = client();
  const p = await register(parallel, 'Paralel', nim(5));
  const race = await Promise.all([kA, kB].map(kelasId => head.manage.enrollStudents([{ praktikanUid: p.uid, kelasId }])));
  assert.deepEqual(race.map(result => ok(result)[0].status).sort(), ['added', 'conflict']);
  pass('Penambahan banyak melaporkan hasil per baris; penempatan bersamaan tidak menggandakan kelas');

  const academic = [{ praktikanUid: s1.user.uid, kelasAkademik: 'C' }];
  assert.equal(ok(await head.manage.setAcademicClasses(academic, false))[0].status, 'differs');
  assert.equal(ok(await head.manage.setAcademicClasses(academic, true))[0].status, 'updated');
  assert.equal((await head.manage.setAcademicClasses([{ praktikanUid: s1.user.uid, kelasAkademik: 'F' }], true)).ok, false);
  assert.equal((await aspro.manage.setAcademicClasses(academic, true)).ok, false);
  assert.equal((await s1.c.manage.setAcademicClasses(academic, true)).ok, false);
  pass('Kelas akademik hanya diubah Aslab, dan nilai lama hanya diganti bila diminta');

  const staffRows = readTable(`email,kelas,lab\n${asprak.email},IF-A,\n${asprak2.email},IF-B,Lab Peta ${run}\n${s1.user.email},IF-B,\n`,
    rules.ASPRAK_COLUMNS).rows.map((row, index) => ({ id: index + 1, line: row.line, values: row.values }));
  const data = await people();
  const assignment = rules.evaluateAssignments(staffRows, { asprak: data.asprak, classes: data.classes,
    praktikanEmails: new Set(data.students.map(row => row.email.toLowerCase())), labs: [{ id: labId, nama: 'Lab Peta ' + run }] });
  assert.deepEqual(assignment.map(row => row.status), ['siap', 'siap', 'masalah']);
  assert.deepEqual((await head.manage.commitAssignments(assignment)).success, 2);
  assert.equal((await head.manage.assignAsprakToKelas(kB, s1.user.uid)).ok, false);
  assert.equal((await profile(s1.user.uid)).role, 'praktikan');
  const held = await first((next, fail) => aspro.classes.subscribeKelas(asprak.uid, next, fail), rows => rows.length === 1);
  assert.equal(held[0].id, kA);
  assert.ok(ok(await aspro.classes.getPraktikanList(held[0])).some(row => row.uid === s1.user.uid));
  assert.equal((await aspro.manage.manageClass({ action: 'archiveClass', kelasId: kA })).ok, false);
  await denied(fs.setDoc(fs.doc(aspro.db, 'lokasiPraktikum', 'asprak-' + run), { nama: 'x', praktikum: course }));
  await denied(fs.getDocsFromServer(fs.query(fs.collection(aspro.db, 'users'), fs.where('role', '==', 'praktikan'))));
  pass('Penugasan Asprak dari CSV tidak mengubah peran; Asprak melihat kelasnya tanpa wewenang administrasi');

  const sessionId = ok(await aspro.sessions.createSesi({ kelasId: kA, asistenId: asprak.uid, lokasiId: labId,
    lab: 'Lab Peta ' + run, tanggal: '2029-03-05', jamMulai: '08:00', jamSelesai: '10:00' }));
  const activity = () => fs.getDocFromServer(fs.doc(s4.c.db, 'aktivitasLab', sessionId));
  const shown = (await until(activity, row => row.exists(), 'ringkasan Peta')).data();
  assert.deepEqual(Object.keys(shown).sort(),
    ['endAt', 'jamMulai', 'jamSelesai', 'kelasNama', 'lokasiId', 'praktikum', 'sesiId', 'startAt', 'status', 'tanggal']);
  await denied(fs.setDoc(fs.doc(s4.c.db, 'aktivitasLab', sessionId), shown));
  const session = (await fs.getDocFromServer(fs.doc(aspro.db, 'sesi', sessionId))).data();
  pass('Ringkasan jadwal lab untuk Peta terbentuk tanpa data peserta dan tidak dapat ditulis klien');

  const request = ok(await s1.c.leave.submitIzin(session, s1.user, reason));
  const analysis = await first((next, fail) => aspro.leave.subscribeAnalysis(request.id, next, fail), Boolean);
  assert.equal(analysis.status, 'selesai');
  // Penyedia mengikuti AI_PROVIDER emulator. Kategori hanya boleh berasal dari Gemini.
  if (analysis.penyedia === 'gemini') {
    assert.ok(['Sakit', 'Keluarga', 'Akademik', 'Organisasi', 'Transportasi', 'Lainnya'].includes(analysis.kategori));
    assert.ok(['positif', 'netral', 'negatif'].includes(analysis.sentimen));
  } else {
    assert.equal(analysis.penyedia, 'lokal');
    assert.equal(analysis.kategori, null);
  }
  console.log('     penyedia AI: ' + analysis.penyedia + ', kategori: ' + analysis.kategori + ', sentimen: ' + analysis.sentimen);
  const analysisRef = db => fs.doc(db, 'analisisIzin', request.id);
  await denied(fs.getDocFromServer(analysisRef(s1.c.db)));
  await denied(fs.getDocFromServer(analysisRef(spare.db)));
  await denied(fs.setDoc(analysisRef(aspro.db), { izinId: request.id }));
  await denied(fs.setDoc(fs.doc(s3.c.db, 'izin', sessionId + '_' + s3.user.uid), { ...request, kategoriAI: 'positif' }));
  assert.equal((await spare.leave.decideIzin(request, asprak2.uid, 'DITERIMA')).ok, false);
  ok(await aspro.leave.decideIzin(request, asprak.uid, 'DITERIMA'));
  pass('Analisis AI dibuat backend, hanya dibaca Asprak terkait; keputusan tetap oleh Asprak');

  await dashboard({ head, otherHead, aspro, kA, labId });

  assert.match((await head.manage.manageClass({ action: 'archiveLab', lokasiId: labId })).message, /masih dipakai/);
  for (const kelasId of [kA, kB]) ok(await head.manage.manageClass({ action: 'archiveClass', kelasId }));
  await until(activity, row => !row.exists(), 'ringkasan Peta dihapus');
  ok(await head.manage.manageClass({ action: 'archiveLab', lokasiId: labId }));
  assert.equal((await fs.getDocFromServer(fs.doc(aspro.db, 'sesi', sessionId))).data().archived, true);
  const offering = (await fs.getDocFromServer(fs.doc(head.db, 'penyelenggaraan', course))).data();
  assert.deepEqual(offering.pemetaanKelas, {});
  pass('Arsip kelas membatalkan sesi mendatang dan pemetaan; lab hanya dapat diarsipkan bila tidak dipakai');

  await migration();
}

// Tanggal 2031 dipakai agar angka periode tidak bercampur dengan data uji lain.
async function dashboard({ head, otherHead, aspro, kA, labId }) {
  const at = value => new Date(value);
  const bill = (id, createdAt, extra = {}) => seedEmulator('tagihanDenda', id + '-' + run, { kelasId: kA, praktikum: course,
    praktikanUid: 'uji', sesiId: 'uji', nominal: 5000, createdAt: at(createdAt), statusPembayaran: 'pending', ...extra });
  const payment = (id, tagihan, status, paidAt, nominal = 5000) => seedEmulator('transaksiPembayaran', id + '-' + run,
    { tagihanId: tagihan + '-' + run, praktikanUid: 'uji', nominal, status, paidAt: paidAt ? at(paidAt) : null });
  // 1 Maret 2031 WIB = 28 Februari 17:00Z sampai 1 Maret 17:00Z.
  await bill('awal', '2031-02-28T17:00:00.000Z');
  await bill('sebelum', '2031-02-28T16:59:59.999Z');
  await bill('akhir', '2031-03-01T16:59:59.999Z', { statusPembayaran: 'success' });
  await bill('sesudah', '2031-03-01T17:00:00.000Z', { statusPembayaran: 'failed' });
  await bill('bebas', '2031-03-01T03:00:00.000Z', { statusPembayaran: 'waived' });
  await bill('lama', '2031-01-10T03:00:00.000Z', { statusPembayaran: 'success' });
  await payment('mock-uji', 'lama', 'success', '2031-03-01T04:00:00.000Z', 7000);
  await payment('sandbox-uji', 'akhir', 'success', '2031-03-01T16:59:59.999Z');
  await payment('gagal-uji', 'sesudah', 'failed', '2031-03-01T05:00:00.000Z');
  await payment('tunggu-uji', 'awal', 'pending', null);
  await payment('luar-uji', 'akhir', 'success', '2031-03-01T17:00:00.000Z');
  const get = async (range, date) => ok(await head.manage.getDashboard(range, date)).finance;
  const day = await get('day', '2031-03-01');
  assert.deepEqual(day.issued, { count: 3, amount: 15000 });
  assert.deepEqual(day.issuedWaived, { count: 1, amount: 5000 });
  assert.deepEqual(day.received, { count: 2, amount: 12000 });
  assert.deepEqual(day.simulated, { count: 1, amount: 7000 });
  assert.deepEqual(day.outstanding, { count: 3, amount: 15000 });
  assert.deepEqual((await get('month', '2031-03-15')).issued, { count: 4, amount: 20000 });
  // Minggu Senin 24 Februari sampai Minggu 2 Maret 2031.
  const week = ok(await head.manage.getDashboard('week', '2031-03-01'));
  assert.deepEqual([week.from, week.to, week.finance.issued.count], ['2031-02-24', '2031-03-02', 5]);
  const report = ok(await head.manage.getDashboard('day', '2031-03-01'));
  assert.equal(report.finance.historyTotal, 5);
  assert.deepEqual(report.finance.history.map(row => row.jenis).sort(), ['diterima', 'diterima', 'terbit', 'terbit', 'terbit']);
  assert.ok(report.finance.history.every((row, index, rows) => !index || rows[index - 1].waktu >= row.waktu));
  assert.deepEqual(report.finance.history.find(row => row.id === 'bayar-mock-uji-' + run).simulasi, true);
  const shownLab = report.labs.find(row => row.id === labId);
  assert.equal(report.activity.lab, report.labs.length);
  assert.deepEqual([shownLab.berikutnya.tanggal, shownLab.berlangsung.length, shownLab.radiusMeters],
    ['2029-03-05', 0, lab.radiusMeters]);
  const planned = ok(await head.manage.getDashboard('day', '2029-03-05'));
  assert.deepEqual([planned.schedule.map(row => row.state), planned.historyTotal], [['akan-datang'], 0]);
  // Sesi yang sudah lewat masuk riwayat beserta rekapnya, bukan jadwal mendatang.
  const pastId = 'lewat-' + run;
  await seedEmulator('sesi', pastId, { praktikum: course, kelasId: kA, kelasNama: 'IF-A', lokasiId: labId, lab: 'Lab Peta ' + run,
    tanggal: '2025-04-07', jamMulai: '08:00', jamSelesai: '10:00', status: 'DITUTUP', asistenId: aspro.auth.currentUser.uid });
  await seedEmulator('presensi', pastId + '_uji', { sesiId: pastId, praktikanUid: 'uji', statusKeterlambatan: 'TERLAMBAT' });
  const before = ok(await head.manage.getDashboard('day', '2025-04-07'));
  assert.deepEqual([before.scheduleTotal, before.history.map(row => [row.sesiId, row.state, row.hadir, row.terlambat])],
    [0, [[pastId, 'selesai', 1, 1]]]);
  const hidden = ok(await otherHead.manage.getDashboard('day', '2025-04-07'));
  assert.deepEqual([hidden.labs.length, hidden.historyTotal, hidden.finance.historyTotal], [0, 0, 0]);
  await withEmulator(({ db }) => Promise.all(['sesi/' + pastId, 'presensi/' + pastId + '_uji'].map(path => db.doc(path).delete())));

  const foreign = ok(await otherHead.manage.getDashboard('month', '2031-03-15'));
  assert.deepEqual([foreign.finance.issued.count, foreign.finance.received.count, foreign.finance.outstanding.count], [0, 0, 0]);
  assert.equal((await aspro.manage.getDashboard('day', '2031-03-01')).ok, false);
  assert.equal((await head.manage.getDashboard('day', '2031-02-30')).ok, false);
  await denied(fs.getDocFromServer(fs.doc(head.db, 'tagihanDenda', 'awal-' + run)));
  pass('Dashboard: terbit menurut createdAt, diterima menurut paidAt terverifikasi, batas hari WIB, lingkup Aslab');
}

async function migration() {
  await withEmulator(async ({ db }) => {
    const subject = 'Migrasi ' + run;
    const docs = {
      ['users/lama-asisten-' + run]: { role: 'ASISTEN', email: 'lama@example.test', nim: null },
      ['users/lama-admin-' + run]: { role: 'ADMIN', email: 'admin@example.test', nim: null },
      ['users/lama-mhs-' + run]: { role: 'PRAKTIKAN', email: 'mhs@example.test', nim: nim(60) },
      ['lokasiPraktikum/lama-' + run]: { nama: 'Lab Lama', praktikum: subject },
      ['kelas/lama-' + run]: { nama: 'IF-L', praktikum: subject, asistenId: '', pesertaUids: [] },
      ['izin/lama-' + run]: { alasan: reason, kategoriAI: 'negatif', status: 'DITERIMA' },
      ['tagihanDenda/lama-' + run]: { kelasId: 'lama-' + run, praktikum: subject, statusPembayaran: 'success', nominal: 1 },
      ['transaksiPembayaran/lama-' + run]: { tagihanId: 'lama-' + run, status: 'success', paidAt: new Date() },
    };
    for (const [path, data] of Object.entries(docs)) await db.doc(path).set(data);
    const own = report => report.changes.filter(line => line.includes(run) || line.includes(nim(60)));
    const dry = await migrate(db);
    assert.ok(own(dry).length >= 6, own(dry).join('\n'));
    assert.equal((await db.doc('users/lama-asisten-' + run).get()).get('role'), 'ASISTEN');
    await migrate(db, { apply: true });
    const read = async path => (await db.doc(path).get()).data();
    assert.equal((await read('users/lama-asisten-' + run)).role, 'asprak');
    assert.equal((await read('users/lama-mhs-' + run)).role, 'praktikan');
    assert.equal((await read('users/lama-admin-' + run)).role, 'ADMIN');
    assert.equal((await db.doc('lingkupAslab/lama-admin-' + run).get()).exists, false);
    assert.equal((await read('nim/' + nim(60))).uid, 'lama-mhs-' + run);
    assert.equal((await read('kelas/lama-' + run)).lokasiId, 'lama-' + run);
    assert.equal((await read('izin/lama-' + run)).kategoriAI, undefined);
    assert.equal((await read('analisisIzin/lama-' + run)).sentimen, 'negatif');
    assert.ok((await read('tagihanDenda/lama-' + run)).paidAt);
    const repeat = await migrate(db);
    assert.deepEqual(own(repeat), []);
    assert.ok(repeat.warnings.some(line => line.includes('lama-admin-' + run)));
    for (const path of [...Object.keys(docs), 'nim/' + nim(60), 'analisisIzin/lama-' + run,
      'mataKuliah/' + subject, 'penyelenggaraan/' + subject]) await db.doc(path).delete();
  });
  pass('Migrasi: simulasi tanpa tulis, penerapan idempoten, akun Admin tidak dinaikkan, data lama dipindahkan');
}

main().catch(error => { console.error(error); process.exitCode = 1; }).finally(close);
