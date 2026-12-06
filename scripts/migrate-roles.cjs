// Migrasi data lama (empat peran dan katalog Admin) ke model tiga peran. Hanya emulator lokal.
//   node scripts/migrate-roles.cjs            simulasi: hanya melaporkan, tidak menulis
//   node scripts/migrate-roles.cjs --apply    menerapkan perubahan
// Aman diulang. Tidak ada dokumen yang dihapus dan tidak ada akun yang dinaikkan kewenangannya:
// akun Admin dan data yang meragukan hanya dilaporkan untuk diputuskan manusia.
/* global __dirname */
const { existsSync } = require('node:fs');
const { resolve } = require('node:path');
const { validNim, parseArgs, FieldValue } = require('./lib/data.cjs');

const ROLE_MAP = { 'ASISTEN LAB': 'aslab', ASISTEN: 'asprak', PRAKTIKAN: 'praktikan' };
const ROLES = Object.values(ROLE_MAP);
const SENTIMENTS = ['positif', 'netral', 'negatif'];

async function migrate(db, { apply = false } = {}) {
  const changes = [];
  const warnings = [];
  const writes = [];
  const change = (summary, write) => { changes.push(summary); writes.push(write); };
  const read = async name => (await db.collection(name).get()).docs;
  const [users, nimDocs, classes, labs, sessions, courses, offerings, scopes, permits, attendance, bills, payments, analyses] =
    await Promise.all(['users', 'nim', 'kelas', 'lokasiPraktikum', 'sesi', 'mataKuliah', 'penyelenggaraan', 'lingkupAslab',
      'izin', 'presensi', 'tagihanDenda', 'transaksiPembayaran', 'analisisIzin'].map(read));
  const ids = docs => new Set(docs.map(row => row.id));

  // Peran: hanya padanan langsung yang diubah.
  const roleOf = new Map();
  for (const user of users) {
    const role = user.get('role');
    const next = ROLE_MAP[role];
    roleOf.set(user.id, next ?? role);
    if (next) change(`users/${user.id}: peran ${role} -> ${next}`, batch => batch.update(user.ref, { role: next }));
    else if (role === 'ADMIN') {
      warnings.push(`users/${user.id} (${user.get('email')}): akun Admin tidak diubah dan tidak dapat masuk. `
        + 'Tetapkan penggantinya lewat provisioning bila diperlukan.');
    } else if (!ROLES.includes(role)) warnings.push(`users/${user.id}: peran "${role}" tidak dikenal.`);
  }

  // Indeks NIM. NIM ganda tidak diputuskan otomatis.
  const holders = new Map();
  for (const user of users) {
    const nim = user.get('nim');
    if (!nim) {
      if (roleOf.get(user.id) === 'praktikan') warnings.push(`users/${user.id}: praktikan tanpa NIM.`);
      continue;
    }
    if (!validNim(nim)) { warnings.push(`users/${user.id}: NIM "${nim}" bukan 14 angka.`); continue; }
    holders.set(nim, [...(holders.get(nim) ?? []), user.id]);
  }
  const claimed = new Map(nimDocs.map(row => [row.id, row.get('uid')]));
  for (const [nim, uids] of holders) {
    if (uids.length > 1) warnings.push(`NIM ${nim} dipakai ${uids.length} akun (${uids.join(', ')}). Perlu diperbaiki manual.`);
    else if (!claimed.has(nim)) {
      change(`nim/${nim}: klaim untuk ${uids[0]}`,
        batch => batch.create(db.doc('nim/' + nim), { uid: uids[0], createdAt: FieldValue.serverTimestamp() }));
    } else if (claimed.get(nim) !== uids[0]) warnings.push(`nim/${nim} tercatat milik akun lain.`);
  }

  // Lab tanpa mata kuliah dan kelas tanpa lab hanya diisi bila jawabannya tunggal.
  const only = values => { const set = [...new Set(values.filter(Boolean))]; return set.length === 1 ? set[0] : null; };
  const labCourse = new Map(labs.map(lab => [lab.id, lab.get('praktikum') || null]));
  for (const lab of labs.filter(row => !row.get('praktikum') && !row.get('archived'))) {
    const course = only(sessions.filter(row => row.get('lokasiId') === lab.id).map(row => row.get('praktikum')));
    if (course) {
      labCourse.set(lab.id, course);
      change(`lokasiPraktikum/${lab.id}: praktikum ${course}`, batch => batch.update(lab.ref, { praktikum: course }));
    } else warnings.push(`lokasiPraktikum/${lab.id} (${lab.get('nama')}): mata kuliah belum dapat ditentukan.`);
  }
  for (const kelas of classes.filter(row => !row.get('lokasiId') && !row.get('archived'))) {
    const course = kelas.get('praktikum');
    const used = only(sessions.filter(row => row.get('kelasId') === kelas.id).map(row => row.get('lokasiId')));
    const lab = used && labCourse.get(used) === course ? used
      : only(labs.filter(row => labCourse.get(row.id) === course && !row.get('archived')).map(row => row.id));
    if (lab) change(`kelas/${kelas.id}: lab ${lab}`, batch => batch.update(kelas.ref, { lokasiId: lab }));
    else warnings.push(`kelas/${kelas.id} (${kelas.get('nama')}): lab belum dapat ditentukan. Aslab perlu memilihnya.`);
  }

  // Katalog mata kuliah dan penyelenggaraan diturunkan dari kelas yang sudah ada.
  const courseNames = [...new Set(classes.filter(row => !row.get('archived')).map(row => row.get('praktikum')).filter(Boolean))];
  const known = ids(courses), offered = ids(offerings);
  for (const course of courseNames) {
    if (course.includes('/')) { warnings.push(`Mata kuliah "${course}" mengandung "/" dan tidak dapat dipakai.`); continue; }
    if (!known.has(course)) {
      change(`mataKuliah/${course}: dibuat`, batch => batch.create(db.doc('mataKuliah/' + course), { nama: course }));
    }
    if (!offered.has(course)) {
      change(`penyelenggaraan/${course}: dibuka dengan periode "Belum ditetapkan"`, batch => batch.create(
        db.doc('penyelenggaraan/' + course), { praktikum: course, periode: 'Belum ditetapkan', aktif: true,
          pemetaanKelas: {}, updatedBy: 'migrasi', updatedAt: FieldValue.serverTimestamp() }));
    }
    if (!scopes.some(scope => roleOf.get(scope.id) === 'aslab' && (scope.get('praktikum') ?? []).includes(course))) {
      warnings.push(`Mata kuliah ${course} belum menjadi tanggung jawab Aslab mana pun. Tetapkan lewat provisioning.`);
    }
  }
  const scoped = ids(scopes);
  for (const [uid, role] of roleOf) {
    if (role === 'aslab' && !scoped.has(uid)) warnings.push(`users/${uid}: Aslab tanpa lingkup. Tidak diberikan otomatis.`);
  }

  // Hasil AI lama dipindahkan keluar dari dokumen izin yang dapat dibaca praktikan.
  const analysed = ids(analyses);
  for (const permit of permits.filter(row => row.get('kategoriAI') !== undefined)) {
    const value = permit.get('kategoriAI');
    change(`izin/${permit.id}: hasil analisis dipindahkan`, batch => {
      if (value && !analysed.has(permit.id)) {
        batch.create(db.doc('analisisIzin/' + permit.id), { izinId: permit.id, status: 'selesai', penyedia: 'lokal',
          kategori: SENTIMENTS.includes(value) ? null : value, sentimen: SENTIMENTS.includes(value) ? value : null,
          keterangan: 'Dipindahkan dari data lama.', dibuatPada: FieldValue.serverTimestamp() });
      }
      batch.update(permit.ref, { kategoriAI: FieldValue.delete() });
    });
  }

  // Bidang turunan untuk rekap dan dashboard.
  const sessionById = new Map(sessions.map(row => [row.id, row]));
  for (const row of attendance) {
    const session = sessionById.get(row.get('sesiId'));
    const patch = {};
    if (!row.get('praktikum') && session?.get('praktikum')) patch.praktikum = session.get('praktikum');
    if (!row.get('tanggal') && session?.get('tanggal')) patch.tanggal = session.get('tanggal');
    if (Object.keys(patch).length) change(`presensi/${row.id}: ${Object.keys(patch).join(', ')}`, batch => batch.update(row.ref, patch));
  }
  for (const bill of bills) {
    const patch = {};
    const session = sessionById.get(bill.get('sesiId'));
    if (!bill.get('praktikum') && session?.get('praktikum')) patch.praktikum = session.get('praktikum');
    if (bill.get('statusPembayaran') === 'success' && !bill.get('paidAt')) {
      const paid = payments.find(row => row.get('tagihanId') === bill.id && row.get('status') === 'success');
      const when = paid?.get('paidAt') ?? paid?.get('updatedAt');
      if (when) patch.paidAt = when;
      else warnings.push(`tagihanDenda/${bill.id}: lunas tanpa transaksi berhasil. Tidak dihitung sebagai dana diterima.`);
    }
    if (Object.keys(patch).length) change(`tagihanDenda/${bill.id}: ${Object.keys(patch).join(', ')}`, batch => batch.update(bill.ref, patch));
  }

  if (apply) {
    // Satu perubahan izin memakai dua tulisan, jadi batch dibatasi jauh di bawah batas 500.
    for (let index = 0; index < writes.length; index += 200) {
      const batch = db.batch();
      writes.slice(index, index + 200).forEach(write => write(batch));
      await batch.commit();
    }
  }

  // Ringkasan Peta disusun ulang dari sesi. Memakai hasil build Functions.
  const activityModule = resolve(__dirname, '../functions/lib/attendance/activity.js');
  const projected = new Set((await read('aktivitasLab')).map(row => row.id));
  const missing = sessions.filter(row => !row.get('archived') && row.get('status') !== 'DITUTUP' && row.get('lokasiId')
    && !projected.has(row.id));
  if (missing.length) {
    if (!existsSync(activityModule)) warnings.push('Build functions dahulu agar ringkasan Peta dapat disusun.');
    else {
      changes.push(`aktivitasLab: ${missing.length} ringkasan jadwal disusun`);
      if (apply) {
        const { projectLabActivity } = require(activityModule);
        for (const session of missing) await projectLabActivity(db, session.id);
      }
    }
  }

  return { apply, changes, warnings };
}

async function main() {
  const { options } = parseArgs(process.argv.slice(2));
  const { withEmulator } = require('./lib/emulator.cjs');
  const report = await withEmulator(({ db }) => migrate(db, { apply: options.apply === true }));
  console.log(report.apply ? 'MIGRASI DITERAPKAN' : 'SIMULASI (tidak ada data yang ditulis)');
  console.log(`Perubahan: ${report.changes.length}`);
  for (const line of report.changes.slice(0, options.semua ? undefined : 40)) console.log('  ' + line);
  if (!options.semua && report.changes.length > 40) console.log('  ... gunakan --semua untuk daftar lengkap');
  console.log(`Perlu perhatian: ${report.warnings.length}`);
  for (const line of report.warnings) console.log('  ' + line);
}

module.exports = { migrate };

if (require.main === module) main().catch(error => { console.error(error.message); process.exitCode = 1; });
