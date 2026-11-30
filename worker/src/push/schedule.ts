// When a reader's next notification is due, in UTC, from their own zone and time. Summer time included.
import { localMidnightUtc, localTime } from '../publish/clock.ts';

export const DEFAULT_TIME = '10:00';
/** Quarter hours from 06:00 to 22:45, because the cron wakes every 15 minutes. */
export const TIME_PATTERN = /^(0[6-9]|1\d|2[0-2]):(00|15|30|45)$/;

export function isTimeZone(tz: unknown): tz is string {
  if (typeof tz !== 'string' || tz.length > 64 || !/^[A-Za-z_]+(\/[A-Za-z0-9_+-]+){0,2}$/.test(tz)) return false;
  try {
    new Intl.DateTimeFormat('en', { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

/** The UTC instant of HH:MM on a local date. */
export function localAt(date: string, time: string, timeZone: string): Date {
  const [h, m] = time.split(':').map(Number) as [number, number];
  const minutes = h * 60 + m;
  let t = new Date(localMidnightUtc(date, timeZone).getTime() + minutes * 60_000);
  // If the clocks moved between midnight and that time, step by the difference once.
  const l = localTime(t, timeZone);
  if (l.date === date && l.minutes !== minutes) t = new Date(t.getTime() + (minutes - l.minutes) * 60_000);
  return t;
}

/** The first HH:MM strictly after `after`. */
export function nextDueUtc(timeZone: string, time: string, after: Date): Date {
  const today = localTime(after, timeZone).date;
  const t = localAt(today, time, timeZone);
  if (t > after) return t;
  const next = new Date(localMidnightUtc(today, timeZone).getTime() + 36 * 3_600_000);
  return localAt(localTime(next, timeZone).date, time, timeZone);
}
