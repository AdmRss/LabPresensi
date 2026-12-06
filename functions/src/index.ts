import { initializeApp } from 'firebase-admin/app';
import { getFirestore, Timestamp } from 'firebase-admin/firestore';
import { getMessaging } from 'firebase-admin/messaging';
import { setGlobalOptions } from 'firebase-functions/v2';
import { defineSecret, defineString } from 'firebase-functions/params';
import { onDocumentCreated, onDocumentUpdated, onDocumentWritten } from 'firebase-functions/v2/firestore';
import { onCall } from 'firebase-functions/v2/https';

import { createFirestoreNotificationStore } from './notifications/firestoreNotificationStore';
import { createNotificationFunctions } from './notifications/notificationFunctions';
import { analyzeLeave } from './ai/analyze';
import { projectLabActivity } from './attendance/activity';
import { recordAttendance } from './attendance/record';
import { getAslabDashboard as readAslabDashboard } from './dashboard/aslabDashboard';
import { setAcademicClass as applyAcademicClass } from './distribution/academic';
import { cancelSession as applyCancellation } from './distribution/cancelSession';
import { manageClass as applyClassChange } from './distribution/classes';
import { enrollPraktikan as applyEnrollment } from './distribution/enroll';
import { manageDistribution as applyDistribution } from './distribution/manage';
import { createLabPolicyReader } from './payments/fines';
import { decideLeave } from './payments/leaveDecision';
import { createPaymentFunctions } from './payments/paymentFunctions';
import { expired } from './retry';

initializeApp();
const region = 'us-central1';
// Batas biaya untuk skala praktikum: tanpa instance cadangan, instance sedikit, dan waktu jalan pendek.
setGlobalOptions({ region, minInstances: 0, maxInstances: 3, memory: '256MiB', timeoutSeconds: 60 });
const db = getFirestore();
const handlers = createNotificationFunctions(
  createFirestoreNotificationStore(db, () => Timestamp.now()),
  getMessaging(),
);

// Presensi satu kelas masuk hampir bersamaan.
export const submitAttendance = onCall({ region, maxInstances: 5 }, req => recordAttendance(db, req.auth?.uid, req.data));
export const manageDistribution = onCall({ region }, req => applyDistribution(db, req.auth?.uid, req.data));
export const manageClass = onCall({ region }, req => applyClassChange(db, req.auth?.uid, req.data));
export const cancelSession = onCall({ region }, req => applyCancellation(db, req.auth?.uid, req.data));
export const enrollPraktikan = onCall({ region }, req => applyEnrollment(db, req.auth?.uid, req.data));
export const setAcademicClass = onCall({ region }, req => applyAcademicClass(db, req.auth?.uid, req.data));
export const projectSessionActivity = onDocumentWritten({ document: 'sesi/{sesiId}', region, retry: true },
  async event => { if (!expired(event)) await projectLabActivity(db, event.params.sesiId); });

// AI hanya bahan pertimbangan. Gemini dipakai bila AI_PROVIDER=gemini; tanpa itu alasan izin tidak dikirim keluar.
const aiProvider = defineString('AI_PROVIDER', { default: 'local' });
const aiModel = defineString('GEMINI_MODEL', { default: 'gemini-3.5-flash-lite' });
const geminiKey = defineSecret('GEMINI_API_KEY');
export const analyzeNewPermission = onDocumentCreated({ document: 'izin/{izinId}', region, secrets: [geminiKey] },
  event => {
    const provider = aiProvider.value();
    return analyzeLeave(db, event.params.izinId, { provider, model: aiModel.value(),
      apiKey: provider === 'gemini' ? geminiKey.value() : undefined });
  });

const paymentPaths = { bills: 'tagihanDenda', payments: 'transaksiPembayaran' };
export const decidePermission = onCall({ region }, req => decideLeave(db, paymentPaths, req.auth?.uid, req.data));
export const getAslabDashboard = onCall({ region }, req => readAslabDashboard(db, paymentPaths, req.auth?.uid, req.data));

const fineAmount = defineString('ATTENDANCE_FINE_AMOUNT_IDR', { default: '' });
export const {
  cancelWaivedCheckout, assessNewAttendance, checkPaymentStatus, createPaymentTransaction, duitkuWebhook,
  notifyFineCreated, notifyPaymentUpdated,
} = createPaymentFunctions(db, paymentPaths,
  createLabPolicyReader(db, () => fineAmount.value()), handlers, region);

export const registerNotificationToken = onCall({ region }, handlers.registerNotificationToken);
export const revokeNotificationToken = onCall({ region }, handlers.revokeNotificationToken);
export const notifySessionUpdated = onDocumentUpdated({ document: 'sesi/{sesiId}', region, retry: true },
  async event => { if (!expired(event)) await handlers.onSessionUpdated(event); });
export const notifyPermissionUpdated = onDocumentUpdated({ document: 'izin/{izinId}', region, retry: true },
  async event => { if (!expired(event)) await handlers.onPermissionUpdated(event); });
