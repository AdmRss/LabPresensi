import type { Sesi } from '@/types';
import { parseDate } from './schedule';

const dayInWib = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Asia/Jakarta', year: 'numeric', month: '2-digit', day: '2-digit',
});

export function todayWib(now = new Date()): Date {
  const parts = dayInWib.formatToParts(now);
  const part = (key: string) => parts.find(value => value.type === key)?.value;
  return parseDate(part('year') + '-' + part('month') + '-' + part('day')) ?? now;
}

export const scheduledTime = (date: string, clock: string) => Date.parse(date + 'T' + clock + ':00+07:00');

// Jam rencana tidak pernah membuka atau menutup sesi. Jam tersebut hanya membatasi
// pengajuan izin, edit jadwal, dan pengelompokan tampilan.
export const plannedStartPassed = (session: Sesi, now = Date.now()) => !!session.startAt && now >= session.startAt.toMillis();

export const plannedEnd = (session: Sesi) => session.endAt?.toMillis() ?? scheduledTime(session.tanggal, session.jamSelesai);

export const lapsed = (session: Sesi, now = Date.now()) => session.status === 'BELUM_DIBUKA' && plannedEnd(session) <= now;
