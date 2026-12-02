import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import test from 'node:test';
import { deleteApp, initializeApp } from 'firebase-admin/app';
import { getFirestore, Timestamp } from 'firebase-admin/firestore';
import { assessAttendance, createFineIfLate, createLabPolicyReader } from '../fines';
import { gatewayStatus, InvalidNotification, sandboxGateway, signedOrder } from '../midtrans';
import { createPaymentTransaction, processPaymentWebhook } from '../transactions';

const policy = { graceMinutes: 5, amount: 12345 }; // Test fixture only.
const serverKey = randomUUID();
const signatureSecret = randomUUID();
const start = Timestamp.fromMillis(Date.UTC(2026, 0, 1));
const cutoff = new Timestamp(start.seconds + 300, 0);

function notice(order: string, amount = '12345.00', signingKey = signatureSecret) {
  return { order_id: order, gross_amount: amount, status_code: '200',
    signature_key: createHash('sha512').update(order + '200' + amount + signingKey).digest('hex') };
}

test('P3-T01/T02/T03 batas grace period inklusif sampai resolusi timestamp', () => {
  assert.equal(assessAttendance(start, start, policy).statusKeterlambatan, 'TEPAT_WAKTU');
  assert.equal(assessAttendance(start, cutoff, policy).statusKeterlambatan, 'TEPAT_WAKTU');
  const late = assessAttendance(start, new Timestamp(cutoff.seconds, 1000), policy);
  assert.equal(late.statusKeterlambatan, 'TERLAMBAT');
  assert.equal(late.durasiLewatToleransiMs, 1);
  const fractional = { ...policy, graceMinutes: 0.125 };
  assert.equal(assessAttendance(start, new Timestamp(start.seconds + 7, 500_000_000), fractional)
    .statusKeterlambatan, 'TEPAT_WAKTU');
  assert.equal(assessAttendance(start, new Timestamp(start.seconds + 7, 500_001_000), fractional)
    .statusKeterlambatan, 'TERLAMBAT');
  assert.throws(() => assessAttendance(start, start, { ...policy, amount: 0 }));
});

test('P3-T07/T09 verifikasi signature dan pemetaan status', () => {
  assert.deepEqual(signedOrder(notice('test'), signatureSecret), { order: 'test', amount: policy.amount });
  assert.throws(() => signedOrder({ ...notice('test'), gross_amount: '1.00' }, signatureSecret), InvalidNotification);
  assert.throws(() => signedOrder(notice('test', '12345.00', serverKey), signatureSecret), InvalidNotification);
  for (const state of ['expire', 'deny', 'failure', 'cancel']) assert.equal(gatewayStatus({ transaction_status: state }), 'failed');
  assert.equal(gatewayStatus({ transaction_status: 'capture', fraud_status: 'challenge' }), 'pending');
  assert.equal(gatewayStatus({ transaction_status: 'capture', status_code: '200' }), null);
  assert.equal(gatewayStatus({ transaction_status: 'settlement', status_code: '200' }), 'success');
  assert.equal(gatewayStatus({ transaction_status: 'unknown' }), null);
});

test('SRS-013/014 Snap hanya menerima nominal backend dan URL checkout Sandbox', async () => {
  const gateway = sandboxGateway(serverKey, async (url, options) => {
    assert.equal(url, 'https://app.sandbox.midtrans.com/snap/v1/transactions');
    assert.equal(new Headers(options?.headers).get('Authorization'), 'Basic ' + Buffer.from(serverKey + ':').toString('base64'));
    assert.deepEqual(JSON.parse(String(options?.body)).transaction_details, { order_id: 'abc', gross_amount: policy.amount });
    return Response.json({ redirect_url: 'https://app.sandbox.midtrans.com/snap/test' });
  });
  assert.match(await gateway.checkout('abc', policy.amount), /sandbox/);
  const wrong = sandboxGateway(serverKey, async () => Response.json({ order_id: 'abc', gross_amount: '1.00',
    redirect_url: 'https://example.org/snap/test', transaction_status: 'settlement' }));
  await assert.rejects(wrong.checkout('abc', policy.amount));
  await assert.rejects(wrong.status('abc', policy.amount));
});

test('P3-T03–T10 tagihan, izin, checkout dan webhook dalam transaksi Firestore', {
  skip: !process.env.FIRESTORE_EMULATOR_HOST?.startsWith('127.0.0.1:'),
}, async t => {
  const app = initializeApp({ projectId: 'demo-labpresensi' }, randomUUID());
  t.after(() => deleteApp(app));
  const db = getFirestore(app);
  const paths = { bills: 'testBills', payments: 'testPayments' };
  const uid = randomUUID();
  const session = randomUUID();
  const location = db.collection('lokasiPraktikum').doc(randomUUID());
  const id = session + '_' + uid;
  const record = { sesiId: session, kelasId: 'k', praktikanUid: uid, recordedAt: new Timestamp(cutoff.seconds + 1, 0) };
  const attendance = db.doc('presensi/' + id);
  const bill = db.collection(paths.bills).doc(id);
  await Promise.all([db.doc('users/' + uid).set({ role: 'PRAKTIKAN' }), attendance.set(record),
    db.doc('sesi/' + session).set({ startAt: start, praktikum: 'Uji', lokasiId: location.id })]);
  let configuredAmount = '';
  const readPolicy = createLabPolicyReader(db, () => configuredAmount);
  const assess = () => createFineIfLate(db, paths, readPolicy, id);
  assert.equal(await assess(), 'policy-unavailable');
  configuredAmount = String(policy.amount);
  assert.equal(await assess(), 'policy-unavailable');
  await location.set({ gracePeriodMinutes: -1 });
  assert.equal(await assess(), 'policy-unavailable');
  await location.set({ gracePeriodMinutes: policy.graceMinutes });
  configuredAmount = '12.5';
  assert.equal(await assess(), 'policy-unavailable');
  assert.equal((await bill.get()).exists, false);
  assert.equal((await attendance.get()).get('statusKeterlambatan'), undefined);
  configuredAmount = String(policy.amount);
  const timelyUid = randomUUID();
  const timelyId = session + '_' + timelyUid;
  const timely = db.collection('presensi').doc(timelyId);
  await timely.set({ ...record, praktikanUid: timelyUid, recordedAt: cutoff });
  await createFineIfLate(db, paths, readPolicy, timelyId);
  assert.equal((await timely.get()).get('statusKeterlambatan'), 'TEPAT_WAKTU');
  assert.equal((await db.collection(paths.bills).doc(timelyId).get()).exists, false);
  const leave = db.doc('izin/' + id);
  await leave.set({ status: 'DITERIMA' });
  await assess();
  assert.equal((await bill.get()).exists, false);
  await leave.delete();
  await Promise.all([assess(), assess()]);
  const frozen = (await attendance.get()).data();
  assert.equal(frozen?.statusKeterlambatan, 'TERLAMBAT');
  assert.equal((await bill.get()).get('nominal'), policy.amount);
  assert.equal((await db.collection(paths.bills).where('praktikanUid', '==', uid).get()).size, 1);
  let order = '';
  let calls = 0;
  let state = 'pending';
  const gateway = sandboxGateway(serverKey, async (url, options) => {
    assert.equal(new Headers(options?.headers).get('Authorization'), 'Basic ' + Buffer.from(serverKey + ':').toString('base64'));
    if (options?.method === 'POST') {
      order = JSON.parse(String(options.body)).transaction_details.order_id;
      calls++;
      return Response.json({ redirect_url: 'https://app.sandbox.midtrans.com/snap/' + order });
    }
    return Response.json({ order_id: order, gross_amount: '12345.00', currency: 'IDR',
      transaction_status: state, status_code: '200' });
  });
  const pay = (who: string = uid, data: object = { tagihanId: id }) => createPaymentTransaction(db, paths, gateway, who, data);
  await assert.rejects(pay('other'));
  await assert.rejects(pay(uid, { tagihanId: id, status: 'success' }));
  await leave.set({ status: 'DITERIMA' });
  await assert.rejects(pay());
  await leave.delete();
  await Promise.allSettled([pay(), pay()]);
  assert.equal((await pay()).checkoutUrl, 'https://app.sandbox.midtrans.com/snap/' + order);
  assert.equal(calls, 1);
  const webhook = (data: object) => processPaymentWebhook(db, paths, signatureSecret, gateway, data);
  await assert.rejects(webhook({ ...notice(order), signature_key: '' }), InvalidNotification);
  await webhook({ ...notice(order), transaction_status: 'settlement' });
  assert.equal((await bill.get()).get('statusPembayaran'), 'pending');
  state = 'expire';
  await webhook(notice(order));
  assert.equal((await bill.get()).get('statusPembayaran'), 'failed');
  const failedOrder = order;
  await pay();
  assert.notEqual(order, failedOrder);
  state = 'settlement';
  await webhook(notice(order));
  const settled = await bill.get();
  assert.equal(settled.get('statusPembayaran'), 'success');
  await webhook(notice(order));
  state = 'pending';
  await webhook(notice(order));
  assert.ok(settled.updateTime?.isEqual((await bill.get()).updateTime!));
  await assert.rejects(pay());
  assert.deepEqual((await attendance.get()).data(), frozen);
  const history = await db.collection(paths.payments).where('praktikanUid', '==', uid).get();
  assert.deepEqual(history.docs.map(row => row.get('status')).sort(), ['failed', 'success']);
});
