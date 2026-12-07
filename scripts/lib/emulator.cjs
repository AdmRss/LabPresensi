// Sambungan skrip data emulator. Hanya emulator lokal: tidak ada jalur ke proyek Firebase asli.
const data = require('./data.cjs');

const project = 'demo-labpresensi';
process.env.FIREBASE_AUTH_EMULATOR_HOST ??= '127.0.0.1:19319';
process.env.FIRESTORE_EMULATOR_HOST ??= '127.0.0.1:18319';
for (const name of ['FIREBASE_AUTH_EMULATOR_HOST', 'FIRESTORE_EMULATOR_HOST']) {
  if (!/^127\.0\.0\.1:\d+$/.test(process.env[name])) throw new Error(name + ' harus menunjuk emulator di 127.0.0.1.');
}
const { initializeApp, deleteApp } = data.load('firebase-admin/app');
const { getAuth } = data.load('firebase-admin/auth');
const { getFirestore } = data.load('firebase-admin/firestore');

async function withEmulator(task) {
  const app = initializeApp({ projectId: project }, 'skrip-' + process.pid + '-' + Date.now());
  try {
    return await task({ auth: getAuth(app), db: getFirestore(app) });
  } finally {
    await deleteApp(app);
  }
}

module.exports = { ...data, project, withEmulator };
