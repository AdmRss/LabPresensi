import type { DocumentData } from 'firebase-admin/firestore';
import { scheduledInstant } from '../notifications/scheduleChanged';

// Sesi selesai: sudah ditutup, dibatalkan, atau tidak pernah dibuka sampai jam rencana berakhir.
export function sessionFinished(session: DocumentData, now = Date.now()): boolean {
  if (session.status === 'DITUTUP' || session.status === 'DIBATALKAN') return true;
  if (session.status !== 'BELUM_DIBUKA') return false;
  const end = scheduledInstant(session, 'endAt', 'jamSelesai');
  return end !== null && end <= now;
}
