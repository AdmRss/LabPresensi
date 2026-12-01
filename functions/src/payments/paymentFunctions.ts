import type { Firestore } from 'firebase-admin/firestore';
import { logger } from 'firebase-functions';
import { defineSecret } from 'firebase-functions/params';
import { onDocumentCreated, onDocumentUpdated } from 'firebase-functions/v2/firestore';
import { HttpsError, onCall, onRequest } from 'firebase-functions/v2/https';
import type { createNotificationFunctions } from '../notifications/notificationFunctions';
import { createFineIfLate, type PaymentCollections, type PolicyReader } from './fines';
import { InvalidNotification, sandboxGateway } from './midtrans';
import { createPaymentTransaction, processPaymentWebhook } from './transactions';

const serverKey = defineSecret('MIDTRANS_SANDBOX_SERVER_KEY');

/** The integrator supplies the approved collection paths and effective policy reader. */
export function createPaymentFunctions(db: Firestore, paths: PaymentCollections, readPolicy: PolicyReader,
  notifications: Pick<ReturnType<typeof createNotificationFunctions>, 'sendPaymentNotification'>, region: string) {
  return {
    assessNewAttendance: onDocumentCreated({ document: 'presensi/{id}', region, retry: true }, async event => {
      await createFineIfLate(db, paths, readPolicy, event.params.id);
    }),
    createPaymentTransaction: onCall({ region, secrets: [serverKey] }, async request => {
      try {
        return await createPaymentTransaction(db, paths, sandboxGateway(serverKey.value()), request.auth?.uid, request.data);
      } catch (error) {
        if (error instanceof HttpsError) throw error;
        logger.error('Gagal menyiapkan checkout Sandbox.', { reason: error instanceof Error ? error.name : 'unknown' });
        throw new HttpsError('unavailable', 'Checkout belum tersedia. Silakan coba lagi.');
      }
    }),
    midtransWebhook: onRequest({ region, secrets: [serverKey] }, async (req, res) => {
      if (req.method !== 'POST') { res.set('Allow', 'POST').sendStatus(405); return; }
      try {
        const key = serverKey.value();
        await processPaymentWebhook(db, paths, key, sandboxGateway(key), req.body);
        res.sendStatus(200);
      } catch (error) {
        const invalid = error instanceof InvalidNotification;
        logger.warn('Webhook Sandbox gagal diproses.', { cause: invalid ? 'invalid-notification' : 'processing-error',
          trace: req.get('x-cloud-trace-context')?.slice(0, 64) });
        res.sendStatus(invalid ? 403 : 503);
      }
    }),
    notifyFineCreated: onDocumentCreated({ document: paths.bills + '/{id}', region, retry: true }, async event => {
      const bill = event.data;
      if (bill) await notifications.sendPaymentNotification('FINE_CREATED', bill.ref.path, event.id, bill.id, bill.get('praktikanUid'));
    }),
    notifyPaymentUpdated: onDocumentUpdated({ document: paths.payments + '/{id}', region, retry: true }, async event => {
      const change = event.data;
      if (!change) return;
      const status = change.after.get('status');
      if (status === change.before.get('status') || (status !== 'success' && status !== 'failed')) return;
      await notifications.sendPaymentNotification(status === 'success' ? 'PAYMENT_SUCCESS' : 'PAYMENT_FAILED',
        change.after.ref.path, event.id, change.after.get('tagihanId'), change.after.get('praktikanUid'));
    }),
  };
}
