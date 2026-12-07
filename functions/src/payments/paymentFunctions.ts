import type { Firestore } from 'firebase-admin/firestore';
import { logger } from 'firebase-functions';
import { defineSecret, defineString } from 'firebase-functions/params';
import { onDocumentCreated, onDocumentUpdated } from 'firebase-functions/v2/firestore';
import { HttpsError, onCall, onRequest } from 'firebase-functions/v2/https';
import type { createNotificationFunctions } from '../notifications/notificationFunctions';
import { expired, HOUR } from '../retry';
import { createFineIfLate, type PaymentCollections, type PolicyReader } from './fines';
import { InvalidNotification, mockGateway, sandboxGateway } from './duitku';
import { cancelLeaveCheckout, createPaymentTransaction, processPaymentWebhook, syncPaymentStatus } from './transactions';

const merchantCode = defineSecret('DUITKU_MERCHANT_CODE');
const apiKey = defineSecret('DUITKU_API_KEY');
const callbackUrl = defineString('DUITKU_CALLBACK_URL', { default: '' });
const secrets = [merchantCode, apiKey];
const account = () => ({ merchantCode: merchantCode.value(), apiKey: apiKey.value() });

function duitku() {
  const project = process.env.GCLOUD_PROJECT;
  return sandboxGateway({ ...account(), returnUrl: 'labpresensi://',
    callbackUrl: callbackUrl.value() || 'https://us-central1-' + project + '.cloudfunctions.net/duitkuWebhook' });
}

function requireLocalPaymentProject() {
  if (process.env.FUNCTIONS_EMULATOR !== 'true') return;
  if (process.env.GCLOUD_PROJECT !== 'demo-labpresensi' ||
      process.env.FIRESTORE_EMULATOR_HOST !== '127.0.0.1:18319' ||
      process.env.FIREBASE_AUTH_EMULATOR_HOST !== '127.0.0.1:19319') {
    throw new Error('Pembayaran lokal memerlukan Auth dan Firestore Emulator pada demo-labpresensi.');
  }
}

function paymentGateway() {
  if (process.env.FUNCTIONS_EMULATOR !== 'true') return duitku();
  requireLocalPaymentProject();
  switch (process.env.P3_PAYMENT_MODE ?? 'mock') {
    case 'mock': return mockGateway();
    case 'sandbox': return duitku();
    default: throw new Error('P3_PAYMENT_MODE harus mock atau sandbox.');
  }
}

/** The integrator supplies the approved collection paths and effective policy reader. */
export function createPaymentFunctions(db: Firestore, paths: PaymentCollections, readPolicy: PolicyReader,
  notifications: Pick<ReturnType<typeof createNotificationFunctions>, 'sendPaymentNotification'>, region: string) {
  return {
    cancelWaivedCheckout: onDocumentUpdated({ document: paths.bills + '/{id}', region, secrets, retry: true }, async event => {
      if (expired(event, 6 * HOUR) || !event.data?.after.get('waivedByLeave') || event.data.before.get('waivedByLeave')) return;
      await cancelLeaveCheckout(db, paths, paymentGateway(), event.params.id);
    }),
    assessNewAttendance: onDocumentCreated({ document: 'presensi/{id}', region, retry: true }, async event => {
      requireLocalPaymentProject();
      if (expired(event, 6 * HOUR)) return;
      const result = await createFineIfLate(db, paths, readPolicy, event.params.id);
      if (result === 'policy-unavailable') {
        logger.warn('Penilaian denda dilewati karena kebijakan belum lengkap atau tidak valid.', { eventId: event.id });
      }
    }),
    checkPaymentStatus: onCall({ region, secrets }, async request => {
      const uid = request.auth?.uid;
      if (!uid) throw new HttpsError('unauthenticated', 'Silakan masuk kembali.');
      try {
        await syncPaymentStatus(db, paths, paymentGateway(), uid, request.data?.tagihanId);
        return { checked: true };
      } catch (error) {
        if (error instanceof HttpsError) throw error;
        logger.error('Gagal memeriksa status pembayaran.', { reason: error instanceof Error ? error.name : 'unknown' });
        throw new HttpsError('unavailable', 'Status pembayaran belum dapat diperiksa. Coba lagi.');
      }
    }),
    createPaymentTransaction: onCall({ region, secrets }, async request => {
      try {
        const gateway = paymentGateway();
        const result = await createPaymentTransaction(db, paths, gateway, request.auth?.uid, request.data);
        return { ...result, mode: gateway.mode };
      } catch (error) {
        if (error instanceof HttpsError) throw error;
        logger.error('Gagal menyiapkan checkout Sandbox.', { reason: error instanceof Error ? error.name : 'unknown' });
        throw new HttpsError('unavailable', 'Checkout belum tersedia. Silakan coba lagi.');
      }
    }),
    duitkuWebhook: onRequest({ region, secrets }, async (req, res) => {
      if (req.method !== 'POST') { res.set('Allow', 'POST').sendStatus(405); return; }
      try {
        await processPaymentWebhook(db, paths, account(), paymentGateway(), req.body);
        res.sendStatus(200);
      } catch (error) {
        const invalid = error instanceof InvalidNotification;
        logger.warn('Webhook Sandbox gagal diproses.', { cause: invalid ? 'invalid-notification' : 'processing-error',
          trace: req.get('x-cloud-trace-context')?.slice(0, 64) });
        res.sendStatus(invalid ? 403 : 503);
      }
    }),
    notifyFineCreated: onDocumentCreated({ document: paths.bills + '/{id}', region, retry: true }, async event => {
      requireLocalPaymentProject();
      const bill = event.data;
      if (bill && !expired(event)) await notifications.sendPaymentNotification('FINE_CREATED', bill.ref.path, event.id, bill.id, bill.get('praktikanUid'));
    }),
    notifyPaymentUpdated: onDocumentUpdated({ document: paths.payments + '/{id}', region, retry: true }, async event => {
      requireLocalPaymentProject();
      const change = event.data;
      if (!change || expired(event) || (change.after.get('cancelledByLeave') && change.after.get('status') === 'failed')) return;
      const status = change.after.get('status');
      if (status === change.before.get('status') || (status !== 'success' && status !== 'failed')) return;
      await notifications.sendPaymentNotification(status === 'success' ? 'PAYMENT_SUCCESS' : 'PAYMENT_FAILED',
        change.after.ref.path, event.id, change.after.get('tagihanId'), change.after.get('praktikanUid'));
    }),
  };
}
