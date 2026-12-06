import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import test from 'node:test';
import { deleteApp, initializeApp } from 'firebase-admin/app';
import { getFirestore, Timestamp } from 'firebase-admin/firestore';
import { assessAttendance, createFineIfLate, createLabPolicyReader } from '../fines';
import { InvalidNotification, sandboxGateway, signedOrder } from '../duitku';
import { createPaymentTransaction, processPaymentWebhook, syncPaymentStatus } from '../transactions';

const policy = { graceMinutes: 5, amount: 12345 }; // Test fixture only.
const account = { merchantCode: 'DSTEST', apiKey: String(randomUUID()),
  callbackUrl: 'https://example.com/callback', returnUrl: 'labpresensi://' };
const start = Timestamp.fromMillis(Date.UTC(2026, 0, 1));
const cutoff = new Timestamp(start.seconds + 300, 0);

function notice(order: string, amount = '12345', apiKey = account.apiKey) {
  return { merchantCode: account.merchantCode, merchantOrderId: order, amount, resultCode: '00',
    signature: createHash('md5').update(account.merchantCode + amount + order + apiKey).digest('hex') };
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

test('P3-T07/T09 verifikasi signature callback dan pemetaan status', async () => {
  const verify = (data: object) => signedOrder(data, account.merchantCode, account.apiKey);
  assert.deepEqual(verify(notice('test')), { order: 'test', amount: policy.amount });
  assert.throws(() => verify({ ...notice('test'), amount: '1' }), InvalidNotification);
  assert.throws(() => verify(notice('test', '12345', 'kunci-lain')), InvalidNotification);
  assert.throws(() => verify({ ...notice('test'), merchantCode: 'LAIN' }), InvalidNotification);
  const state = (statusCode: string) => sandboxGateway(account, async () =>
    Response.json({ merchantOrderId: 'test', amount: '12345', statusCode })).status('test', policy.amount);
  assert.equal((await state('00')).status, 'success');
  assert.equal((await state('01')).status, 'pending');
  assert.equal((await state('02')).status, 'failed');
  assert.equal((await state('99')).status, null);
  for (const missing of [new Response('Transaction not found', { status: 400 }), new Response('{}', { status: 404 })]) {
    assert.equal((await sandboxGateway(account, async () => missing).status('test', policy.amount)).status, null);
  }
  await assert.rejects(sandboxGateway(account, async () => new Response('Wrong signature', { status: 400 }))
    .status('test', policy.amount));
});

test('SRS-013/014 checkout hanya memakai nominal backend dan URL Duitku Sandbox', async () => {
  const url = 'https://app-sandbox.duitku.com/redirect_checkout?reference=abc';
  const gateway = sandboxGateway(account, async (target, options) => {
    assert.equal(target, 'https://api-sandbox.duitku.com/api/merchant/createInvoice');
    const headers = new Headers(options?.headers);
    assert.equal(headers.get('x-duitku-signature'), createHash('sha256')
      .update(account.merchantCode + headers.get('x-duitku-timestamp') + account.apiKey).digest('hex'));
    const body = JSON.parse(String(options?.body));
    assert.deepEqual([body.merchantOrderId, body.paymentAmount, body.email], ['abc', policy.amount, 'uji@example.com']);
    return Response.json({ statusCode: '00', paymentUrl: url });
  });
  assert.equal(await gateway.checkout('abc', policy.amount, 'uji@example.com'), url);
  const wrong = sandboxGateway(account, async () => Response.json({ statusCode: '00', merchantOrderId: 'abc', amount: '1',
    paymentUrl: 'https://example.org/redirect' }));
  await assert.rejects(wrong.checkout('abc', policy.amount, 'uji@example.com'));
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
  await Promise.all([db.doc('users/' + uid).set({ role: 'praktikan' }), attendance.set(record),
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
  let state = '01';
  const gateway = sandboxGateway(account, async (url, options) => {
    const body = JSON.parse(String(options?.body));
    if (String(url).endsWith('/createInvoice')) {
      order = body.merchantOrderId;
      calls++;
      return Response.json({ statusCode: '00', paymentUrl: 'https://app-sandbox.duitku.com/' + order });
    }
    return Response.json({ merchantOrderId: body.merchantOrderId, amount: '12345', statusCode: state });
  });
  const pay = (who: string = uid, data: object = { tagihanId: id }) => createPaymentTransaction(db, paths, gateway, who, data);
  await assert.rejects(pay('other'));
  await assert.rejects(pay(uid, { tagihanId: id, status: 'success' }));
  await leave.set({ status: 'DITERIMA' });
  await assert.rejects(pay());
  await leave.delete();
  await Promise.allSettled([pay(), pay()]);
  assert.equal((await pay()).checkoutUrl, 'https://app-sandbox.duitku.com/' + order);
  assert.equal(calls, 1);
  const webhook = (data: object) => processPaymentWebhook(db, paths, account, gateway, data);
  await assert.rejects(webhook({ ...notice(order), signature: '' }), InvalidNotification);
  // resultCode pada callback tidak dipercaya; status diambil dari gateway.
  await webhook(notice(order));
  assert.equal((await bill.get()).get('statusPembayaran'), 'pending');
  state = '02';
  await webhook(notice(order));
  assert.equal((await bill.get()).get('statusPembayaran'), 'failed');
  const failedOrder = order;
  await pay();
  assert.notEqual(order, failedOrder);
  // Pemeriksaan status oleh praktikan menggantikan callback yang tidak sampai ke komputer lokal.
  await assert.rejects(syncPaymentStatus(db, paths, gateway, 'other', id));
  state = '00';
  await syncPaymentStatus(db, paths, gateway, uid, id);
  const settled = await bill.get();
  assert.equal(settled.get('statusPembayaran'), 'success');
  await webhook(notice(order));
  state = '01';
  await webhook(notice(order));
  assert.ok(settled.updateTime?.isEqual((await bill.get()).updateTime!));
  await assert.rejects(pay());
  assert.deepEqual((await attendance.get()).data(), frozen);
  const history = await db.collection(paths.payments).where('praktikanUid', '==', uid).get();
  assert.deepEqual(history.docs.map(row => row.get('status')).sort(), ['failed', 'success']);
});
