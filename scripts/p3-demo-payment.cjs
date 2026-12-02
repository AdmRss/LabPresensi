const { createHash, randomUUID } = require('node:crypto');
const { createRequire } = require('node:module');
const { resolve } = require('node:path');

const projectId = 'demo-labpresensi';
const webhook = 'http://127.0.0.1:15319/' + projectId + '/us-central1/midtransWebhook';
const mode = process.env.P3_PAYMENT_MODE;
const amount = Number(process.env.ATTENDANCE_FINE_AMOUNT_IDR);

async function seed(uid, tolerance) {
  if (!uid || uid.includes('/') || !tolerance || !Number.isFinite(Number(tolerance)) || Number(tolerance) <= 0) {
    throw new Error('Usage: seed PRAKTIKAN_UID GRACE_MINUTES');
  }
  process.env.FIRESTORE_EMULATOR_HOST = '127.0.0.1:18319';
  const requireFunctions = createRequire(resolve(__dirname, '../functions/package.json'));
  const { initializeApp, deleteApp } = requireFunctions('firebase-admin/app');
  const { getFirestore, Timestamp } = requireFunctions('firebase-admin/firestore');
  const app = initializeApp({ projectId });
  try {
    const db = getFirestore(app);
    if ((await db.doc('users/' + uid).get()).get('role') !== 'PRAKTIKAN') {
      throw new Error('Praktikan profile was not found in the Firestore Emulator.');
    }
    const id = randomUUID();
    const location = db.collection('lokasiPraktikum').doc(id);
    const session = db.collection('sesi').doc(id);
    const recordedAt = Timestamp.now();
    const startAt = Timestamp.fromMillis(recordedAt.toMillis() - (Number(tolerance) * 60_000 + 60_000));
    const attendance = db.collection('presensi').doc(session.id + '_' + uid);
    const batch = db.batch();
    batch.create(location, { nama: 'Lab demo P3', praktikum: 'Demo P3', gracePeriodMinutes: Number(tolerance) });
    batch.create(session, { lokasiId: location.id, startAt, praktikum: 'Demo P3', kelasId: 'demo-p3' });
    batch.create(attendance, { sesiId: session.id, praktikanUid: uid, kelasId: 'demo-p3', recordedAt });
    await batch.commit();
    console.log('Attendance ID / expected bill ID: ' + attendance.id);
  } finally {
    await deleteApp(app);
  }
}

async function settleMock(order) {
  const signingKey = process.env.MIDTRANS_SANDBOX_SIGNATURE_SECRET_KEY;
  if (mode !== 'mock' || !signingKey || !/^mock-[0-9a-f-]{36}$/.test(order ?? '')) {
    throw new Error('Usage in mock mode with a local signature secret: settle MOCK_ORDER_ID');
  }
  const gross = amount + '.00';
  const signature = createHash('sha512').update(order + '200' + gross + signingKey).digest('hex');
  const result = await fetch(webhook, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ order_id: order, gross_amount: gross, status_code: '200', signature_key: signature }),
    signal: AbortSignal.timeout(15_000),
  });
  if (!result.ok) throw new Error('Mock webhook HTTP ' + result.status);
  console.log('Mock webhook HTTP ' + result.status);
}

async function main() {
  if (!['mock', 'sandbox'].includes(mode) || !Number.isSafeInteger(amount) || amount <= 0) {
    throw new Error('Set P3_PAYMENT_MODE and ATTENDANCE_FINE_AMOUNT_IDR in functions/.env.local.');
  }
  const [command, first, second] = process.argv.slice(2);
  if (command === 'seed') return seed(first, second);
  if (command === 'settle') return settleMock(first);
  throw new Error('Expected seed or settle.');
}

main().catch(error => { console.error(error.message); process.exitCode = 1; });
