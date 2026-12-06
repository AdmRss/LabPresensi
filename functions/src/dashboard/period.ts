export type DashboardRange = 'day' | 'week' | 'month';
export type Period = { start: number; end: number; from: string; to: string };

const DAY = 86_400_000;
const WIB = 7 * 3_600_000;

const key = (utcMidnight: number) => new Date(utcMidnight).toISOString().slice(0, 10);

/**
 * Batas periode menurut Asia/Jakarta (UTC+7, tanpa daylight saving). Minggu dimulai hari Senin.
 * `start` inklusif, `end` eksklusif, keduanya epoch milidetik. `from`/`to` adalah tanggal WIB inklusif.
 */
export function periodWib(range: DashboardRange, date: string): Period | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return null;
  const anchor = Date.parse(date + 'T00:00:00Z');
  if (!Number.isFinite(anchor) || key(anchor) !== date) return null;
  let first = anchor;
  let next = anchor + DAY;
  if (range === 'week') {
    first = anchor - ((new Date(anchor).getUTCDay() + 6) % 7) * DAY;
    next = first + 7 * DAY;
  } else if (range === 'month') {
    const day = new Date(anchor);
    first = Date.UTC(day.getUTCFullYear(), day.getUTCMonth(), 1);
    next = Date.UTC(day.getUTCFullYear(), day.getUTCMonth() + 1, 1);
  } else if (range !== 'day') return null;
  return { start: first - WIB, end: next - WIB, from: key(first), to: key(next - DAY) };
}

export const todayWibKey = (now = Date.now()) => key(now + WIB);
