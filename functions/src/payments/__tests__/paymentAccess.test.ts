import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import { initializeApp as adminApp, deleteApp as deleteAdmin } from 'firebase-admin/app';
import { getFirestore as adminDb } from 'firebase-admin/firestore';
import { initializeApp, deleteApp } from 'firebase/app';
import { connectAuthEmulator, createUserWithEmailAndPassword, getAuth, signInWithEmailAndPassword } from 'firebase/auth';
import { collection, connectFirestoreEmulator, doc, getDocFromServer, getDocsFromServer, getFirestore,
  query, updateDoc, where } from 'firebase/firestore';

// Run only against the integration proposal, with disposable local emulators.
const host = /^127\.0\.0\.1:(\d+)$/.exec(process.env.FIRESTORE_EMULATOR_HOST ?? '');
const accountsHost = /^127\.0\.0\.1:(\d+)$/.exec(process.env.FIREBASE_AUTH_EMULATOR_HOST ?? '');
test('P3-T08/T14 kepemilikan, larangan menulis dan riwayat setelah membuka ulang client', {
  skip: !host || !accountsHost || process.env.P3_TEST_PROPOSED_RULES !== '1',
}, async t => {
  const projectId = 'demo-labpresensi';
  const admin = adminApp({ projectId }, randomUUID());
  t.after(() => deleteAdmin(admin));
  const createClient = () => {
    const app = initializeApp({ projectId, apiKey: 'demo-test-only' }, randomUUID());
    const auth = getAuth(app);
    connectAuthEmulator(auth, 'http://' + accountsHost![0], { disableWarnings: true });
    const db = getFirestore(app);
    connectFirestoreEmulator(db, '127.0.0.1', Number(host![1]));
    return { app, auth, db };
  };
  const first = createClient();
  const other = createClient();
  t.after(() => deleteApp(other.app));
  const email = randomUUID() + '@example.org';
  const password = randomUUID();
  const owner = (await createUserWithEmailAndPassword(first.auth, email, password)).user.uid;
  const outsider = (await createUserWithEmailAndPassword(other.auth, randomUUID() + '@example.org', password)).user.uid;
  const store = adminDb(admin);
  const payment = { praktikanUid: owner, nominal: 12345, status: 'success' };
  const billPath = 'tagihanDenda/' + owner;
  const paymentPath = 'transaksiPembayaran/' + owner;
  await Promise.all([store.doc('users/' + owner).set({ role: 'PRAKTIKAN' }), store.doc('users/' + outsider).set({ role: 'PRAKTIKAN' }),
    store.doc(billPath).set({ praktikanUid: owner, statusPembayaran: 'pending' }), store.doc(paymentPath).set(payment)]);
  for (const path of [billPath, paymentPath]) {
    assert.ok((await getDocFromServer(doc(first.db, path))).exists());
    await assert.rejects(getDocFromServer(doc(other.db, path)), { code: 'permission-denied' });
    await assert.rejects(updateDoc(doc(first.db, path), { nominal: 1, statusPembayaran: 'success' }), { code: 'permission-denied' });
  }
  await assert.rejects(getDocsFromServer(collection(first.db, 'tagihanDenda')), { code: 'permission-denied' });
  await deleteApp(first.app);
  const reopened = createClient();
  t.after(() => deleteApp(reopened.app));
  await signInWithEmailAndPassword(reopened.auth, email, password);
  const restored = await getDocsFromServer(query(collection(reopened.db, 'transaksiPembayaran'), where('praktikanUid', '==', owner)));
  assert.deepEqual(restored.docs.map(row => row.data()), [payment]);
});
