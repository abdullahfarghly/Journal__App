// The cron runs in UTC; the paper lives in Cairo time, summer time included.

export interface LocalTime {
  date: string; // YYYY-MM-DD
  minutes: number; // minutes since local midnight
}

export function localTime(now: Date, timeZone = 'Africa/Cairo'): LocalTime {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
      .formatToParts(now)
      .map(p => [p.type, p.value]),
  );
  return { date: `${parts.year}-${parts.month}-${parts.day}`, minutes: Number(parts.hour) * 60 + Number(parts.minute) };
}

/** The UTC instant of local midnight starting `date`, found by stepping (handles any offset). */
export function localMidnightUtc(date: string, timeZone = 'Africa/Cairo'): Date {
  const guess = new Date(`${date}T00:00:00Z`);
  for (const offsetH of [-4, -3, -2, -1, 0, 1, 2, 3, 4]) {
    const t = new Date(guess.getTime() + offsetH * 3_600_000);
    const l = localTime(t, timeZone);
    if (l.date === date && l.minutes === 0) return t;
  }
  return guess;
}

export const FETCH_AT = 5 * 60 + 30; // 05:30 Cairo
export const PUBLISH_AT = 9 * 60 + 30; // 09:30 Cairo, before the 10:00 notification
/** After noon a late edition is not published that day: readers keep yesterday's with a clear note. */
export const PUBLISH_UNTIL = 12 * 60;
