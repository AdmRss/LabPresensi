// Regresi Sprint 1-4 pada model tiga peran.
// Build functions, jalankan emulator auth,firestore,functions untuk demo-labpresensi.
// Gunakan P3_PAYMENT_MODE=mock, ATTENDANCE_FINE_AMOUNT_IDR positif dan secret webhook lokal.
const { assert, fs, httpsCallable, createUserWithEmailAndPassword, lab, gpsSample, excusedLabel, projectId,
  functionsPort, run, password, pass, ok, client, observe, follow, seedEmulator, register, provision,
  close } = require('./lib/appClient.cjs');
const { withEmulator } = require('./lib/emulator.cjs');

async function settleMock(order, nominal) {
  const merchantCode = process.env.DUITKU_MERCHANT_CODE;
  const apiKey = process.env.DUITKU_API_KEY;
  assert.ok(merchantCode && apiKey, 'Atur DUITKU_MERCHANT_CODE dan DUITKU_API_KEY sesuai secret emulator mock.');
  const amount = String(nominal);
  const signature = require('node:crypto').createHash('md5').update(merchantCode + amount + order + apiKey).digest('hex');
  const response = await fetch('http://127.0.0.1:' + functionsPort + '/demo-labpresensi/us-central1/duitkuWebhook', {
    method: 'POST', body: new URLSearchParams({ merchantCode, amount, merchantOrderId: order, resultCode: '00', signature }),
  });
  assert.equal(response.status, 200);
}

async function main() {
  process.env.EXPO_PUBLIC_AI_API_URL = '';
  fs.setLogLevel(process.argv.includes('--trace-firestore') ? 'warn' : 'silent');
  const a = client(), twin = client(), b = client(), aslab = client(), student = client(), second = client();
  const owner = await provision(a, 'Asprak', 'asprak');
  const other = await provision(b, 'AsprakB', 'asprak');
  const head = await provision(aslab, 'AslabQA', 'aslab');
  const nimPrefix = String(parseInt(run, 16)).padStart(13, '0');
  const user = await register(student, 'Praktikan', nimPrefix + '1');
  const another = await register(second, 'PraktikanB', nimPrefix + '2');
  ok(await twin.account.loginAccount({ email: owner.email, password }));
  assert.equal(user.nim, nimPrefix + '1');
  const userRef = fs.doc(student.db, 'users', user.uid);
  assert.equal((await fs.getDocFromServer(userRef)).data().role, 'praktikan');
  const { registrationErrors } = student.load('src/features/auth/validation');
  for (const nim of ['123', '123456789012345', '0012345678901A']) {
    assert.ok(registrationErrors({ nama: user.nama, email: user.email, password, konfirmasi: password, nim }).nim);
  }
  const unprovisioned = client();
  const email = 'role-check-' + run + '@example.test';
  const { user: newUser } = await createUserWithEmailAndPassword(unprovisioned.auth, email, password);
  const ref0 = fs.doc(unprovisioned.db, 'users', newUser.uid);
  for (const role of ['asprak', 'aslab', 'ADMIN']) {
    await assert.rejects(fs.setDoc(ref0, { ...user, uid: newUser.uid, email, role }), { code: 'permission-denied' });
    await assert.rejects(fs.updateDoc(userRef, { role }), { code: 'permission-denied' });
  }
  ok(await student.account.logoutAccount());
  assert.equal((await student.account.loginAccount({ email: user.email, password: 'incorrect' })).ok, false);
  ok(await student.account.loginAccount({ email: user.email, password }));
  pass('Registrasi praktikan, NIM 14 angka, login ulang dan penolakan peran istimewa pada pendaftaran mandiri');

  const router = a.load('src/navigation/AppRouter').AppRouter;
  function render(profile) {
    a.viewAuth.user = profile;
    return require('react-dom/server').renderToStaticMarkup(require('react').createElement(router));
  }
  assert.match(render(null), /aria-label="Masuk"/);
  assert.match(render(owner), /Navigasi Asprak/);
  assert.match(render(user), /Navigasi praktikan/);
  assert.match(render(head), /Navigasi Aslab/);
  assert.doesNotMatch(render(owner) + render(user) + render(head), /Admin/);
  pass('Render terpisah untuk login, Aslab, Asprak dan praktikan tanpa peran Admin');

  const lokasiId = 'lab-' + run;
  // Mata kuliah unik per proses agar pengujian tidak menimpa data demo.
  const course = 'PBP ' + run;
  await seedEmulator('lingkupAslab', head.uid, { praktikum: [course] });
  await fs.setDoc(fs.doc(aslab.db, 'lokasiPraktikum', lokasiId),
    { nama: 'Lab QA', praktikum: course, ...lab, gracePeriodMinutes: 1 });
  const createClass = nama => aslab.manage.manageClass({ action: 'createClass', praktikum: course, nama, lokasiId });
  await seedEmulator('penyelenggaraan', course, { praktikum: course, periode: 'QA', aktif: false, pemetaanKelas: {} });
  assert.equal((await createClass('IF-A ' + run)).ok, false);
  ok(await aslab.manage.saveOffering({ praktikum: course, periode: 'QA ' + run, aktif: true, pemetaanKelas: {} }));
  const parallel = await Promise.all([createClass('IF-A ' + run), createClass(' if-a  ' + run)]);
  assert.equal(parallel.filter(result => result.ok).length, 1, JSON.stringify(parallel));
  const cid = parallel.find(result => result.ok).data.id;
  assert.equal((await a.manage.manageClass({ action: 'createClass', praktikum: course, nama: 'Asprak ' + run, lokasiId })).ok, false);
  ok(await aslab.manage.assignAsprakToKelas(cid, owner.uid));
  const ref = fs.doc(a.db, 'kelas', cid);
  assert.deepEqual(ok(await a.classes.getPraktikanList((await fs.getDocFromServer(ref)).data())), []);
  for (const writer of [a.db, aslab.db]) {
    await assert.rejects(fs.updateDoc(fs.doc(writer, 'kelas', cid), { pesertaUids: [user.uid] }), { code: 'permission-denied' });
  }
  const membership = follow((next, fail) => student.attendance.subscribeToStudentSessions(user.uid,
    () => {}, fail, () => {}, next), 'Kelas praktikan');
  try {
    await membership.until(rows => rows.length === 0);
    ok(await aslab.manage.assignPraktikanToKelas(cid, user.uid));
    await membership.until(rows => rows.some(row => row.id === cid));
    ok(await aslab.manage.manageClass({ action: 'updateClass', kelasId: cid, nama: 'IF-A QA ' + run, lokasiId }));
    await membership.until(rows => rows.some(row => row.id === cid && row.nama === 'IF-A QA ' + run));
  } finally {
    membership.stop();
  }
  assert.deepEqual(ok(await a.classes.getPraktikanList((await fs.getDocFromServer(ref)).data())).map(row => row.uid), [user.uid]);
  pass('Kelas dibuat Aslab pada penyelenggaraan aktif, nama unik, peserta hanya lewat backend dan sinkron ke mahasiswa');

  const base = { kelasId: cid, asistenId: owner.uid, lokasiId, lab: 'Lab QA', tanggal: '2028-02-29',
    jamMulai: '08:00', jamSelesai: '10:00' };
  const schedule = a.load('src/features/kelola/schedule');
  const clock = a.load('src/features/kelola/sessionClock');
  const leap = schedule.parseDate(base.tanggal);
  assert.equal(schedule.dateKey(leap), base.tanggal);
  assert.equal(schedule.parseDate('2027-02-29'), null);
  assert.equal(clock.scheduledTime(base.tanggal, base.jamMulai), Date.parse('2028-02-29T01:00:00Z'));
  assert.equal(schedule.dateKey(clock.todayWib(new Date('2026-11-19T18:00:00Z'))), '2026-11-20');
  for (const patch of [{ jamSelesai: '09:59' }, { jamSelesai: '10:01' }, { jamSelesai: '08:00' },
    { tanggal: '2025-01-01' }, { tanggal: '2028-02-31' }, { lokasiId: '' }]) {
    assert.equal((await a.sessions.createSesi({ ...base, ...patch })).ok, false);
  }
  const first = ok(await a.sessions.createSesi({ ...base, date: leap, start: 480, end: 600 }));
  const firstRef = fs.doc(a.db, 'sesi', first);
  const upcoming = (await fs.getDocFromServer(firstRef)).data();
  assert.equal(upcoming.startAt.toMillis(), clock.scheduledTime(base.tanggal, base.jamMulai));
  assert.equal(upcoming.endAt.toMillis() - upcoming.startAt.toMillis(), 7_200_000);
  assert.equal(upcoming.status, 'BELUM_DIBUKA');
  assert.equal((await b.sessions.openSesi(first, other.uid)).ok, false);
  await assert.rejects(fs.updateDoc(firstRef, { archived: true }), { code: 'permission-denied' });
  assert.equal((await a.sessions.markAssistantPresent(upcoming, owner.uid)).ok, false);
  await assert.rejects(fs.updateDoc(firstRef, { endAt: fs.Timestamp.fromMillis(upcoming.endAt.toMillis() + 1) }),
    { code: 'permission-denied' });
  ok(await a.sessions.updateSesi(first, owner.uid, base));
  pass('Picker, WIB, durasi dua jam, tanggal lampau, timestamp, larangan hapus dan batas sesi');
  const attempts = await Promise.all([a.sessions.createSesi({ ...base, jamMulai: '10:00', jamSelesai: '12:00' }),
    twin.sessions.createSesi({ ...base, jamMulai: '11:00', jamSelesai: '13:00' })]);
  assert.equal(attempts.filter(result => result.ok).length, 1, JSON.stringify(attempts));
  assert.equal(attempts.find(result => !result.ok).code, 'SESSION_CONFLICT');
  assert.equal((await b.sessions.createSesi({ ...base, asistenId: other.uid })).ok, false);
  pass('Bentrok antartransaksi, jadwal bersisian dan kepemilikan kelas');

  const check = (s, c = student, who = user, sample = gpsSample()) => c.attendance.createPresensi(s.id, who, sample);
  const records = async (s, c = student, who = user) => (await fs.getDocsFromServer(fs.query(
    fs.collection(c.db, 'presensi'), fs.where('praktikanUid', '==', who.uid), fs.where('sesiId', '==', s.id)))).docs;
  const getSession = async id => (await fs.getDocFromServer(fs.doc(a.db, 'sesi', id))).data();
  const decision = async (session, request) => {
    ok(await a.leave.decideIzin(request, owner.uid, 'DITERIMA'));
    const rows = await observe((next, fail) => a.recap.subscribeRecap(session, next, fail),
      items => items.some(row => row.uid === user.uid && row.status === excusedLabel));
    assert.equal(rows.filter(row => ['Hadir', 'Tepat waktu', 'Terlambat'].includes(row.status)).length, 0);
    const history = await observe((next, fail) => student.recap.subscribeHistory(user.uid, next, fail),
      items => items.some(row => row.id === request.id && row.status === excusedLabel));
    assert.equal(history.filter(row => row.id === request.id).length, 1);
  };
  const submitLeave = async session => ok(await student.leave.submitIzin(session, user, 'Alasan sintetis untuk pengujian.'));
  const leave = await submitLeave(upcoming);
  assert.equal((await b.leave.decideIzin(leave, other.uid, 'DITERIMA')).ok, false);
  await decision(upcoming, leave);
  ok(await a.sessions.openSesi(first, owner.uid));
  assert.equal((await check(upcoming)).message, excusedLabel);
  assert.equal((await records(upcoming)).length, 0);
  ok(await a.sessions.closeSesi(first, owner.uid));
  pass('Izin sebelum presensi tampil sebagai tidak hadir dengan izin di kedua peran');

  const { startAt, endAt, jadwalTerdaftar, ...template } = upcoming;
  assert.ok(startAt && endAt && jadwalTerdaftar);
  async function fixture(label, extra) {
    const id = label + '-' + run;
    await seedEmulator('sesi', id, { ...template, id, ...extra });
    return getSession(id);
  }
  const planned = { startAt: new Date(Date.now() - 600000), endAt: new Date(Date.now() + 6600000) };
  const active = await fixture('active', planned);
  assert.equal((await check(active)).code, 'functions/failed-precondition');
  assert.equal((await records(active)).length, 0);
  assert.equal((await student.leave.submitIzin(active, user, 'Alasan sintetis untuk pengujian.')).code, 'SESSION_NOT_AVAILABLE');
  assert.equal((await a.sessions.updateSesi(active.id, owner.uid, base)).code, 'INVALID_STATUS');
  await assert.rejects(fs.updateDoc(fs.doc(b.db, 'sesi', active.id), { status: 'DIBUKA', openedAt: new Date().toISOString(),
    actualOpenedAt: fs.serverTimestamp(), slotTerdaftar: true }), { code: 'permission-denied' });
  ok(await a.sessions.openSesi(active.id, owner.uid));
  const opened = await getSession(active.id);
  assert.ok(opened.actualOpenedAt instanceof fs.Timestamp);
  assert.ok(opened.startAt.isEqual(active.startAt));
  ok(await a.sessions.markAssistantPresent(opened, owner.uid));
  assert.equal((await check(active, second, another)).code, 'functions/permission-denied');
  const checkDevice = student.load('src/features/attendance/services/checkAttendance').checkAttendance;
  student.device.permission = 'denied';
  await assert.rejects(checkDevice(active.id, user, lab, true), /Izin lokasi ditolak/);
  student.device.permission = 'granted';
  student.device.enabled = false;
  await assert.rejects(checkDevice(active.id, user, lab, true), /GPS mati/);
  student.device.enabled = true;
  assert.equal((await check(active, student, user, { ...gpsSample(), latitude: -7.01, distanceMeters: 0,
    effectiveRadiusMeters: 99999 })).code, 'functions/out-of-range');
  assert.equal((await check(active, student, user, { ...gpsSample(), timestamp: Date.now() - 120000 })).code, 'functions/invalid-argument');
  assert.equal((await records(active)).length, 0);
  await assert.rejects(fs.setDoc(fs.doc(student.db, 'presensi', active.id + '_' + user.uid),
    { sesiId: active.id, praktikanUid: user.uid, recordedAt: fs.serverTimestamp() }), { code: 'permission-denied' });
  pass('Belum dibuka, bukan anggota, GPS mati, izin ditolak, di luar radius, sampel basi dan tulis langsung ditolak');
  // Sampel kedua meniru jam perangkat yang sedikit mendahului server.
  const simultaneous = await Promise.all([check(active, student, user, { ...gpsSample(), latitude: -7.0008 }),
    check(active, student, user, { ...gpsSample(), latitude: -7.0008, timestamp: Date.now() + 5000 })]);
  assert.equal(simultaneous.filter(r => r.ok).length, 1, JSON.stringify(simultaneous));
  assert.equal(simultaneous.find(r => !r.ok).code, 'functions/already-exists');
  const entries = await records(active);
  assert.equal(entries.length, 1);
  const [entry] = entries;
  assert.ok(entry.get('recordedAt') instanceof fs.Timestamp);
  assert.ok(entry.get('distanceMeters') > 50 && entry.get('distanceMeters') < lab.radiusMeters);
  await observe((next, fail) => a.recap.subscribeRecap(active, next, fail),
    rows => rows.some(row => ['Hadir', 'Tepat waktu', 'Terlambat'].includes(row.status)
      && Date.parse(row.time) === entry.get('recordedAt').toDate().getTime()));
  ok(await a.sessions.closeSesi(active.id, owner.uid));
  assert.ok((await getSession(active.id)).actualClosedAt instanceof fs.Timestamp);
  ok(await aslab.manage.assignPraktikanToKelas(cid, another.uid));
  assert.equal((await check(active, second, another)).code, 'functions/failed-precondition');
  assert.equal((await records(active, second, another)).length, 0);
  pass('Dua pengiriman simultan menjadi satu presensi dengan waktu server di rekap. Sesi tertutup menolak peserta lain');

  const legacy = await fixture('legacy', {});
  ok(await a.sessions.openSesi(legacy.id, owner.uid));
  ok((await checkDevice(legacy.id, user, lab, true)).result);
  ok(await a.sessions.closeSesi(legacy.id, owner.uid));
  const missingLab = await fixture('legacy-unconfigured', { lokasiId: null, status: 'DIBUKA' });
  assert.equal((await check(missingLab)).code, 'functions/failed-precondition');
  assert.equal((await records(missingLab)).length, 0);
  ok(await a.sessions.closeSesi(missingLab.id, owner.uid));
  pass('Sesi lama tanpa timestamp rencana menggunakan status tersimpan. Lab tanpa konfigurasi ditolak');

  for (const stage of ['bill', 'checkout', 'paid']) {
    // Izin diajukan sebelum jam mulai, lalu jam rencana digeser ke masa lalu.
    const future = { startAt: new Date(Date.now() + 600000), endAt: new Date(Date.now() + 7800000) };
    const request = await submitLeave(await fixture('late-' + stage, future));
    const session = await fixture('late-' + stage, planned);
    const id = request.id;
    const bill = fs.doc(student.db, 'tagihanDenda', id);
    ok(await a.sessions.openSesi(session.id, owner.uid));
    ok(await check(session));
    const audit = (await records(session))[0].get('recordedAt');
    await observe((next, fail) => fs.onSnapshot(fs.query(fs.collection(student.db, 'tagihanDenda'),
      fs.where('praktikanUid', '==', user.uid)), next, fail), snap => snap.docs.some(row => row.id === id));
    const checkout = httpsCallable(student.functions, 'createPaymentTransaction');
    let order;
    if (stage !== 'bill') {
      const result = await checkout({ tagihanId: id });
      assert.equal(result.data.mode, 'mock');
      order = new URL(result.data.checkoutUrl).pathname.slice(1);
    }
    const getBill = async () => (await fs.getDocFromServer(bill)).data();
    const payment = order && fs.doc(student.db, 'transaksiPembayaran', order);
    let paidSnapshot;
    if (stage === 'paid') {
      await settleMock(order, (await getBill()).nominal);
      paidSnapshot = await fs.getDocFromServer(payment);
      assert.equal(paidSnapshot.get('status'), 'success');
    }
    await decision(session, request);
    await httpsCallable(a.functions, 'decidePermission')({ izinId: id, status: 'DITERIMA' });
    const invoice = await getBill();
    assert.equal(invoice.statusPembayaran, stage === 'paid' ? 'success' : 'waived');
    assert.equal(invoice.reviewRequired, stage === 'paid');
    const reviewFlag = async () => (await fs.getDocFromServer(fs.doc(a.db, 'izin', id))).get('perluTinjauanBayar') === true;
    assert.equal(await reviewFlag(), stage === 'paid');
    await assert.rejects(checkout({ tagihanId: id }), { code: 'functions/failed-precondition' });
    assert.ok((await records(session))[0].get('recordedAt').isEqual(audit));
    if (paidSnapshot) assert.deepEqual((await fs.getDocFromServer(payment)).data(), paidSnapshot.data());
    if (stage === 'checkout') {
      await observe((next, fail) => fs.onSnapshot(payment, next, fail), snap => snap.get('cancelledByLeave') === true);
      await settleMock(order, invoice.nominal);
      await settleMock(order, invoice.nominal);
      assert.equal((await getBill()).reviewRequired, true);
      assert.equal(await reviewFlag(), true);
      assert.equal((await fs.getDocFromServer(payment)).get('status'), 'success');
    }
    const invoices = await fs.getDocsFromServer(fs.query(fs.collection(student.db, 'tagihanDenda'),
      fs.where('praktikanUid','==',user.uid), fs.where('sesiId','==',session.id)));
    assert.equal(invoices.size, 1);
    ok(await a.sessions.closeSesi(session.id, owner.uid));
    pass('Izin, riwayat, rekap dan tagihan konsisten pada tahap ' + stage + ' termasuk pemrosesan ulang');
  }
  await distribution({ student, second, user, another });

  ok(await aslab.manage.manageClass({ action: 'archiveClass', kelasId: cid }));
  await observe((next, fail) => student.recap.subscribeHistory(user.uid, next, fail),
    rows => rows.some(row => row.id === active.id + '_' + user.uid));

}
// Sprint 4: dua Aslab berbeda lingkup, dua Asprak, praktikan dipindahkan, sesi aktif dan rekap lama.
async function distribution({ student, second, user, another }) {
  const x = client(), y = client(), one = client(), two = client();
  const asprakX = await provision(x, 'AsprakX', 'asprak');
  const asprakY = await provision(y, 'AsprakY', 'asprak');
  const aslabOne = await provision(one, 'AslabSatu', 'aslab');
  const aslabTwo = await provision(two, 'AslabDua', 'aslab');
  const basis = 'Basis Data ' + run, jaringan = 'Jaringan ' + run;
  await assert.rejects(fs.setDoc(fs.doc(one.db, 'lingkupAslab', aslabOne.uid), { praktikum: [basis] }),
    { code: 'permission-denied' });
  await seedEmulator('lingkupAslab', aslabOne.uid, { praktikum: [basis] });
  await seedEmulator('lingkupAslab', aslabTwo.uid, { praktikum: [jaringan] });
  ok(await one.manage.saveOffering({ praktikum: basis, periode: 'QA', aktif: true, pemetaanKelas: {} }));
  ok(await two.manage.saveOffering({ praktikum: jaringan, periode: 'QA', aktif: true, pemetaanKelas: {} }));
  await assert.rejects(fs.getDocFromServer(fs.doc(one.db, 'lingkupAslab', aslabTwo.uid)), { code: 'permission-denied' });

  const labA = 'lab-a-' + run, labB = 'lab-b-' + run;
  const area = { ...lab, gracePeriodMinutes: 10 };
  await fs.setDoc(fs.doc(one.db, 'lokasiPraktikum', labA), { nama: 'Lab A', praktikum: basis, ...area });
  await fs.setDoc(fs.doc(two.db, 'lokasiPraktikum', labB), { nama: 'Lab B', praktikum: jaringan, ...area });
  for (const [ref, data] of [
    [fs.doc(one.db, 'lokasiPraktikum', 'lintas-' + run), { nama: 'Lintas', praktikum: jaringan }],
    [fs.doc(one.db, 'lokasiPraktikum', 'tanpa-' + run), { nama: 'Tanpa mata kuliah' }],
  ]) await assert.rejects(fs.setDoc(ref, data), { code: 'permission-denied' });
  await assert.rejects(fs.updateDoc(fs.doc(one.db, 'lokasiPraktikum', labB), { radiusMeters: 5 }), { code: 'permission-denied' });
  await assert.rejects(fs.updateDoc(fs.doc(one.db, 'lokasiPraktikum', labA), { praktikum: jaringan }), { code: 'permission-denied' });
  await assert.rejects(fs.updateDoc(fs.doc(x.db, 'lokasiPraktikum', labA), { radiusMeters: 5 }), { code: 'permission-denied' });
  await fs.updateDoc(fs.doc(one.db, 'lokasiPraktikum', labA), { radiusMeters: 130 });
  pass('Konfigurasi lab dibatasi pada mata kuliah tanggung jawab tiap Aslab');

  async function makeClass(aslabClient, uid, nama, praktikum, lokasiId) {
    const { id } = ok(await aslabClient.manage.manageClass({ action: 'createClass', praktikum, nama, lokasiId }));
    ok(await aslabClient.manage.assignAsprakToKelas(id, uid));
    return id;
  }
  const k1 = await makeClass(one, asprakX.uid, 'Kel-1', basis, labA);
  const k2 = await makeClass(one, asprakY.uid, 'Kel-2', basis, labA);
  const k3 = await makeClass(two, asprakY.uid, 'Kel-3', jaringan, labB);
  const read = async (c, name, id) => (await fs.getDocFromServer(fs.doc(c.db, name, id))).data();
  await assert.rejects(read(two, 'kelas', k1), { code: 'permission-denied' });
  await assert.rejects(read(y, 'kelas', k1), { code: 'permission-denied' });
  await assert.rejects(read(student, 'kelas', k1), { code: 'permission-denied' });
  await assert.rejects(fs.getDocsFromServer(fs.collection(one.db, 'kelas')), { code: 'permission-denied' });
  await assert.rejects(read(one, 'users', aslabTwo.uid), { code: 'permission-denied' });
  const managed = await observe((next, fail) => one.manage.subscribeManagedClasses([basis], next, fail), rows => rows.length === 2);
  assert.deepEqual(managed.map(row => row.id).sort(), [k1, k2].sort());
  assert.equal((await two.manage.assignPraktikanToKelas(k1, user.uid)).ok, false);
  assert.equal((await x.manage.assignPraktikanToKelas(k1, user.uid)).ok, false);
  assert.equal((await student.manage.assignAsprakToKelas(k1, asprakY.uid)).ok, false);
  ok(await one.manage.assignPraktikanToKelas(k1, user.uid));
  ok(await one.manage.assignPraktikanToKelas(k1, another.uid));
  assert.equal((await one.manage.assignPraktikanToKelas(k1, asprakY.uid)).ok, false);
  assert.equal((await one.manage.transferPraktikanKelas({ fromKelasId: k1, toKelasId: k3, praktikanUid: another.uid })).ok, false);
  pass('Aslab lain, Asprak dan Praktikan ditolak membaca atau mengubah distribusi di luar kewenangan');

  const plan = (kelasId, uid, tanggal, jamMulai = '08:00', jamSelesai = '10:00') =>
    ({ kelasId, asistenId: uid, lokasiId: labA, lab: 'Lab A', tanggal, jamMulai, jamSelesai });
  const done = ok(await x.sessions.createSesi(plan(k1, asprakX.uid, '2029-01-10')));
  const next = ok(await x.sessions.createSesi(plan(k1, asprakX.uid, '2029-01-11')));
  const clash = ok(await y.sessions.createSesi(plan(k2, asprakY.uid, '2029-01-11', '09:00', '11:00')));
  const upcoming = await read(x, 'sesi', next);
  const request = ok(await student.leave.submitIzin(upcoming, user, 'Alasan sintetis untuk pengujian.'));
  const old = 'lama-' + run;
  await seedEmulator('sesi', old, { ...upcoming, id: old, startAt: new Date(Date.now() - 86400000),
    endAt: new Date(Date.now() - 79200000), tanggal: '2026-01-05', status: 'DITUTUP', jadwalTerdaftar: false });

  ok(await x.sessions.openSesi(done, asprakX.uid));
  assert.deepEqual((await read(x, 'pesertaSesi', done)).pesertaUids, [user.uid, another.uid]);
  await assert.rejects(read(two, 'pesertaSesi', done), { code: 'permission-denied' });
  assert.ok((await read(student, 'pesertaSesi', done)).pesertaUids.includes(user.uid));
  await assert.rejects(fs.updateDoc(fs.doc(x.db, 'pesertaSesi', done), { pesertaUids: [] }), { code: 'permission-denied' });
  const move = { fromKelasId: k1, toKelasId: k2, praktikanUid: another.uid };
  assert.match((await one.manage.transferPraktikanKelas(move)).message, /masih dibuka/);
  assert.match((await one.manage.removePraktikanKelas(k1, another.uid)).message, /masih dibuka/);
  assert.match((await one.manage.assignAsprakToKelas(k1, asprakY.uid)).message, /masih dibuka/);
  ok(await student.attendance.createPresensi(done, user, gpsSample()));
  ok(await x.sessions.closeSesi(done, asprakX.uid));
  const recap = async (id, size) => {
    const session = await read(x, 'sesi', id);
    // Status ketepatan waktu ditambahkan trigger sesudah presensi, jadi tunggu sampai penilaian selesai.
    const rows = await observe((done_, fail) => x.recap.subscribeRecap(session, done_, fail),
      list => list.length === size && list.every(row => row.status !== 'Hadir'));
    return rows.map(row => [row.uid, row.status]).sort();
  };
  const before = { done: await recap(done, 2), old: await recap(old, 2) };
  pass('Perubahan distribusi ditahan selama sesi masih dibuka; salinan peserta dibuat saat dibuka');

  assert.deepEqual(ok(await one.manage.transferPraktikanKelas(move)), { handedOver: 0, waiting: 0 });
  assert.deepEqual((await read(one, 'kelas', k1)).pesertaUids, [user.uid]);
  assert.deepEqual((await read(one, 'kelas', k2)).pesertaUids, [another.uid]);
  assert.deepEqual(await recap(done, 2), before.done);
  assert.deepEqual(await recap(old, 2), before.old);
  await recap(next, 1);
  assert.deepEqual((await read(one, 'pesertaSesi', old)).pesertaUids.sort(), [user.uid, another.uid].sort());
  await observe((done_, fail) => second.attendance.subscribeToStudentSessions(another.uid, done_, fail, () => {}),
    rows => rows.some(row => row.id === clash) && !rows.some(row => row.id === next));
  pass('Memindahkan praktikan tidak mengubah rekap sesi selesai, termasuk sesi lama tanpa salinan');

  for (const actor of [two, y, second]) assert.equal((await actor.manage.removePraktikanKelas(k2, another.uid)).ok, false);
  ok(await one.manage.removePraktikanKelas(k2, another.uid));
  ok(await one.manage.removePraktikanKelas(k2, another.uid));
  assert.deepEqual((await read(one, 'kelas', k2)).pesertaUids, []);
  await observe((done_, fail) => second.attendance.subscribeToStudentSessions(another.uid, done_, fail, () => {}),
    rows => !rows.some(row => row.id === clash));
  assert.deepEqual(await recap(done, 2), before.done);
  assert.deepEqual(await recap(old, 2), before.old);
  assert.ok(await read(second, 'sesi', done));
  ok(await one.manage.assignPraktikanToKelas(k2, another.uid));
  pass('Mengeluarkan praktikan hanya oleh Aslab terkait, aman diulang, dan tidak menghapus riwayat');

  assert.match((await one.manage.assignAsprakToKelas(k1, asprakY.uid)).message, /bertabrakan/);
  assert.equal((await read(one, 'kelas', k1)).asistenId, asprakX.uid);
  const swap = { fromKelasId: k1, toKelasId: k2, asprakUid: asprakX.uid };
  assert.equal((await two.manage.transferAsprakKelas(swap)).ok, false);
  assert.deepEqual(ok(await one.manage.transferAsprakKelas(swap)), { handedOver: 2, waiting: 0 });
  const handed = await read(y, 'sesi', next);
  assert.equal(handed.asistenId, asprakY.uid);
  assert.ok(handed.startAt.isEqual(upcoming.startAt) && handed.endAt.isEqual(upcoming.endAt));
  assert.deepEqual([handed.tanggal, handed.jamMulai, handed.lokasiId, handed.lab],
    [upcoming.tanggal, upcoming.jamMulai, upcoming.lokasiId, upcoming.lab]);
  assert.equal((await read(x, 'sesi', clash)).asistenId, asprakX.uid);
  assert.equal((await read(x, 'sesi', done)).asistenId, asprakX.uid);
  assert.deepEqual(await recap(done, 2), before.done);
  assert.deepEqual(await recap(old, 2), before.old);
  const permit = { ...request, asistenId: asprakY.uid };
  assert.equal((await read(y, 'izin', request.id)).asistenId, asprakY.uid);
  assert.equal((await x.leave.decideIzin(request, asprakX.uid, 'DITERIMA')).ok, false);
  ok(await y.leave.decideIzin(permit, asprakY.uid, 'DITERIMA'));
  assert.equal((await x.sessions.openSesi(next, asprakX.uid)).ok, false);
  assert.equal((await y.sessions.createSesi(plan(k1, asprakY.uid, '2029-01-11'))).code, 'SESSION_CONFLICT');
  ok(await y.sessions.updateSesi(next, asprakY.uid, plan(k1, asprakY.uid, '2029-01-11', '13:00', '15:00')));
  const reused = ok(await y.sessions.createSesi(plan(k1, asprakY.uid, '2029-01-11')));
  ok(await y.sessions.openSesi(next, asprakY.uid));
  assert.deepEqual((await read(y, 'pesertaSesi', next)).pesertaUids, [user.uid]);
  ok(await y.sessions.closeSesi(next, asprakY.uid));
  pass('Pertukaran Asprak menyerahkan sesi mendatang, izin dan reservasi tanpa mengubah jadwal; rekap lama tetap');

  const empty = 'kosong-' + run;
  await seedEmulator('kelas', empty, { id: empty, nama: 'Kel-kosong', praktikum: basis, asistenId: '',
    pesertaUids: [], createdAt: new Date().toISOString() });
  const waiting = ok(await x.sessions.createSesi(plan(k2, asprakX.uid, '2029-01-12')));
  const vacated = ok(await one.manage.transferAsprakKelas({ fromKelasId: k2, toKelasId: empty, asprakUid: asprakX.uid }));
  assert.equal(vacated.waiting, 2);
  assert.equal((await x.sessions.openSesi(waiting, asprakX.uid)).code, 'NOT_ASSIGNED');
  assert.match((await one.manage.assignAsprakToKelas(k2, asprakY.uid)).message, /bertabrakan/);
  ok(await y.sessions.updateSesi(reused, asprakY.uid, plan(k1, asprakY.uid, '2029-01-14')));
  assert.equal(ok(await one.manage.assignAsprakToKelas(k2, asprakY.uid)).handedOver, 2);
  assert.equal((await read(y, 'sesi', waiting)).asistenId, asprakY.uid);
  const orphan = 'yatim-' + run;
  await seedEmulator('sesi', orphan, { ...upcoming, id: orphan, startAt: new Date(Date.now() - 600000),
    endAt: new Date(Date.now() + 6600000), status: 'DIBUKA', jadwalTerdaftar: false });
  ok(await x.sessions.closeSesi(orphan, asprakX.uid));
  pass('Kelas tanpa Asprak menunggu pengganti; petugas tercatat tetap dapat menutup sesi lamanya');

  // Pembatalan sesi yang belum dibuka. Pada titik ini AsprakY memegang Kel-1 dengan satu peserta.
  const planned = ok(await y.sessions.createSesi(plan(k1, asprakY.uid, '2029-02-01')));
  const target = await read(y, 'sesi', planned);
  const pending = ok(await student.leave.submitIzin(target, user, 'Alasan sintetis untuk pengujian.'));
  await assert.rejects(fs.updateDoc(fs.doc(y.db, 'sesi', planned), { status: 'DIBATALKAN' }), { code: 'permission-denied' });
  for (const actor of [x, one, student]) assert.equal((await actor.sessions.cancelSesi(planned, actor.auth.currentUser.uid)).ok, false);
  const attended = 'presensi/' + planned + '_uji';
  await seedEmulator('presensi', planned + '_uji', { sesiId: planned, praktikanUid: 'uji' });
  assert.match((await y.sessions.cancelSesi(planned, asprakY.uid)).message, /presensi atau tagihan/);
  await withEmulator(({ db }) => db.doc(attended).delete());
  ok(await y.sessions.cancelSesi(planned, asprakY.uid));
  ok(await y.sessions.cancelSesi(planned, asprakY.uid));
  const gone = await read(y, 'sesi', planned);
  assert.deepEqual([gone.status, gone.cancelledBy, gone.jadwalTerdaftar, gone.archived ?? false], ['DIBATALKAN', asprakY.uid, false, false]);
  assert.ok(gone.cancelledAt instanceof fs.Timestamp);
  assert.equal((await y.sessions.openSesi(planned, asprakY.uid)).ok, false);
  await assert.rejects(fs.updateDoc(fs.doc(y.db, 'sesi', planned), { status: 'BELUM_DIBUKA' }), { code: 'permission-denied' });
  assert.match((await y.leave.decideIzin({ ...pending, asistenId: asprakY.uid }, asprakY.uid, 'DITERIMA')).message, /dibatalkan/);
  assert.equal((await read(y, 'izin', pending.id)).status, 'MENUNGGU');
  await observe((done_, fail) => student.recap.subscribeHistory(user.uid, done_, fail),
    rows => rows.some(row => row.id === planned + '_' + user.uid && row.status === 'Dibatalkan'));
  await observe((done_, fail) => y.recap.subscribeRecap(gone, done_, fail),
    rows => rows.length === 1 && rows[0].status === 'Dibatalkan');
  const replacement = ok(await y.sessions.createSesi(plan(k1, asprakY.uid, '2029-02-01')));
  const report = ok(await one.manage.getDashboard('day', '2029-02-01'));
  assert.deepEqual([report.schedule.map(row => row.sesiId), report.history.map(row => [row.sesiId, row.state]),
    report.activity.sesiDijadwalkan], [[replacement], [[planned, 'dibatalkan']], 1]);
  const silent = ok(await y.sessions.createSesi(plan(k1, asprakY.uid, '2029-02-02')));
  ok(await y.sessions.cancelSesi(silent, asprakY.uid));
  assert.equal((await student.leave.submitIzin(await read(y, 'sesi', silent), user, 'Alasan sintetis untuk pengujian.')).code,
    'SESSION_NOT_AVAILABLE');
  ok(await y.sessions.openSesi(replacement, asprakY.uid));
  assert.match((await y.sessions.cancelSesi(replacement, asprakY.uid)).message, /belum dibuka/);
  ok(await y.sessions.closeSesi(replacement, asprakY.uid));
  pass('Pembatalan sesi: hanya Asprak berwenang sebelum dibuka; riwayat dan izin tetap, jadwal bebas kembali');
}

main().catch(error => { console.error(error); process.exitCode = 1; }).finally(close);
