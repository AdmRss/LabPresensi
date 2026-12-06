// Provisioning tepercaya untuk emulator lokal: katalog mata kuliah, akun staf, dan lingkup Aslab.
// Dijalankan pengelola sistem, bukan dari aplikasi. Aslab tidak dapat memperluas lingkupnya sendiri.
//   node scripts/provision.cjs mata-kuliah "Nama Mata Kuliah"
//   node scripts/provision.cjs akun <email> "Nama" <aslab|asprak> --password=... [--nim=14angka]
//   node scripts/provision.cjs lingkup <emailAslab> "MK1,MK2"     ("-" untuk mencabut semua)
//   node scripts/provision.cjs daftar
const { validNim, withEmulator, ensureAccount, createIfMissing, parseArgs } = require('./lib/emulator.cjs');

const courseName = value => {
  const name = (value ?? '').trim();
  if (!name || name.length > 100 || name.includes('/')) throw new Error('Nama mata kuliah tidak valid.');
  return name;
};

const commands = {
  async 'mata-kuliah'({ db }, [name]) {
    const nama = courseName(name);
    const created = await createIfMissing(db.doc('mataKuliah/' + nama), { nama });
    return created ? `Mata kuliah ${nama} ditambahkan.` : `Mata kuliah ${nama} sudah ada.`;
  },
  async akun({ auth, db }, [email, nama, role], { password, nim }) {
    if (!email || !nama?.trim() || !['aslab', 'asprak'].includes(role)) {
      throw new Error('Gunakan: akun <email> "Nama" <aslab|asprak> --password=... Praktikan mendaftar sendiri.');
    }
    if (nim && !validNim(nim)) throw new Error('NIM harus 14 angka.');
    const result = await ensureAccount(auth, db, { email, nama: nama.trim(), role, nim: nim || null, password });
    if (result.conflict) throw new Error(`Akun ${email} tidak diubah: ${result.conflict}.`);
    return result.profileCreated ? `Akun ${role} ${email} siap.` : `Akun ${email} sudah ada; tidak ada yang diubah.`;
  },
  async lingkup({ auth, db }, [email, list]) {
    if (!email || !list) throw new Error('Gunakan: lingkup <emailAslab> "MK1,MK2"');
    const user = await auth.getUserByEmail(email);
    if ((await db.doc('users/' + user.uid).get()).get('role') !== 'aslab') throw new Error(email + ' bukan akun Aslab.');
    const courses = list === '-' ? [] : [...new Set(list.split(',').map(courseName))];
    // Query "in" Firestore menerima paling banyak 30 nilai.
    if (courses.length > 30) throw new Error('Maksimal 30 mata kuliah per Aslab.');
    for (const course of courses) {
      if (!(await db.doc('mataKuliah/' + course).get()).exists) {
        throw new Error(`Mata kuliah "${course}" belum ada di katalog.`);
      }
    }
    await db.doc('lingkupAslab/' + user.uid).set({ praktikum: courses });
    return `Lingkup ${email}: ${courses.join(', ') || '(kosong)'}`;
  },
  async daftar({ auth, db }) {
    const lines = ['Mata kuliah: ' + (await db.collection('mataKuliah').get()).docs.map(row => row.id).join(', ')];
    for (const row of (await db.collection('users').where('role', '==', 'aslab').get()).docs) {
      const scope = (await db.doc('lingkupAslab/' + row.id).get()).get('praktikum') ?? [];
      lines.push(`${(await auth.getUser(row.id)).email}: ${scope.join(', ') || '(belum ada tanggung jawab)'}`);
    }
    return lines.join('\n');
  },
};

async function main() {
  const { positional: [name, ...rest], options } = parseArgs(process.argv.slice(2));
  if (!commands[name]) throw new Error('Perintah: ' + Object.keys(commands).join(' | '));
  console.log(await withEmulator(context => commands[name](context, rest, options)));
}

main().catch(error => { console.error(error.message); process.exitCode = 1; });
