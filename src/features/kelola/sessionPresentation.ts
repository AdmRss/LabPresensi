import type { Sesi } from '@/types';
import { lapsed } from './sessionClock';

export function sessionSections(sessions: Sesi[], now: number) {
  const groups: Record<Sesi['status'], Sesi[]> = { DIBUKA: [], BELUM_DIBUKA: [], DITUTUP: [], DIBATALKAN: [] };
  const missed: Sesi[] = [];
  for (const session of sessions) {
    (lapsed(session, now) ? missed : groups[session.status]).push(session);
  }
  return [
    { key: 'open', title: 'Sedang dibuka', data: groups.DIBUKA },
    { key: 'upcoming', title: 'Belum dibuka', data: groups.BELUM_DIBUKA },
    { key: 'missed', title: 'Jadwal lewat, belum dibuka', data: missed },
    { key: 'closed', title: 'Sesi ditutup', data: groups.DITUTUP },
    { key: 'cancelled', title: 'Sesi dibatalkan', data: groups.DIBATALKAN },
  ].filter(section => section.data.length);
}
