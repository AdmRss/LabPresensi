import { logger } from 'firebase-functions';

export const HOUR = 3_600_000;

/**
 * Trigger dengan retry diulang platform sampai 24 jam. Event yang terus gagal dihentikan lebih awal
 * agar tidak menambah pemakaian; peristiwanya dicatat sebagai error untuk ditindaklanjuti.
 */
export function expired(event: { id?: string; time?: string }, maxAgeMs = HOUR) {
  const age = Date.now() - Date.parse(event.time ?? '');
  if (!(age > maxAgeMs)) return false;
  logger.error('Event dihentikan setelah batas percobaan ulang.', { eventId: event.id, ageMs: age });
  return true;
}
