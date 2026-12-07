// Operasi data yang dipakai skrip emulator dan seeder cloud. Memuat berkas ini tidak mengatur tujuan apa pun.
/* global __dirname */
const { createRequire } = require('node:module');
const { resolve } = require('node:path');

const load = createRequire(resolve(__dirname, '../../functions/package.json'));
const { FieldValue, Timestamp } = load('firebase-admin/firestore');

const ROLES = ['aslab', 'asprak', 'praktikan'];
const validNim = value => /^[0-9]{14}$/.test(value);

/**
 * Membuat akun Auth dan profil bila belum ada. Akun yang sudah ada tidak diubah: password, nama,
 * peran, dan NIM tetap. Perbedaan dilaporkan sebagai konflik agar diputuskan manusia.
 */
async function ensureAccount(auth, db, { email, password, nama, role, nim }) {
  if (!ROLES.includes(role)) throw new Error('Peran tidak dikenal: ' + role);
  const outcome = { email, uid: null, authCreated: false, profileCreated: false, conflict: null };
  let user;
  try {
    user = await auth.getUserByEmail(email);
  } catch (error) {
    if (error.code !== 'auth/user-not-found') throw error;
    if (!password || password.length < 6) throw new Error('Password minimal 6 karakter diperlukan untuk ' + email);
    try {
      user = await auth.createUser({ email, password, displayName: nama });
      outcome.authCreated = true;
    } catch (failure) {
      // Permintaan yang terkirim ulang saat jaringan putus dapat berhasil lebih dulu. Pakai akun itu.
      if (failure.code !== 'auth/email-already-exists') throw failure;
      user = await auth.getUserByEmail(email);
    }
  }
  outcome.uid = user.uid;
  const profile = db.doc('users/' + user.uid);
  const index = nim && validNim(nim) ? db.doc('nim/' + nim) : null;
  await db.runTransaction(async tx => {
    outcome.profileCreated = false;
    outcome.conflict = null;
    const [current, claimed] = await Promise.all([tx.get(profile), index ? tx.get(index) : null]);
    if (current.exists && current.get('role') !== role) {
      outcome.conflict = `peran tersimpan "${current.get('role')}" berbeda dari "${role}"`;
      return;
    }
    if (claimed?.exists && claimed.get('uid') !== user.uid) {
      outcome.conflict = 'NIM ' + nim + ' sudah dipakai akun lain';
      return;
    }
    if (!current.exists) {
      tx.create(profile, { uid: user.uid, nama, email, role, nim: nim || null, createdAt: new Date().toISOString() });
      outcome.profileCreated = true;
    }
    const stored = current.exists ? current.get('nim') : nim;
    if (index && !claimed.exists && stored === nim) tx.create(index, { uid: user.uid, createdAt: FieldValue.serverTimestamp() });
  });
  return outcome;
}

/** Membuat dokumen hanya bila belum ada. */
async function createIfMissing(ref, data) {
  try {
    await ref.create(data);
    return true;
  } catch (error) {
    if (error.code === 6) return false;
    throw error;
  }
}

/** Opsi berbentuk --nama=nilai; sisanya argumen posisi. */
function parseArgs(argv) {
  const positional = [];
  const options = {};
  for (const item of argv) {
    const match = /^--([^=]+)(?:=(.*))?$/.exec(item);
    if (match) options[match[1]] = match[2] ?? true;
    else positional.push(item);
  }
  return { positional, options };
}

async function inChunks(items, size, task) {
  const results = [];
  for (let index = 0; index < items.length; index += size) {
    results.push(...await Promise.all(items.slice(index, index + size).map(task)));
  }
  return results;
}

module.exports = { load, ROLES, validNim, ensureAccount, createIfMissing, parseArgs, inChunks, FieldValue, Timestamp };
