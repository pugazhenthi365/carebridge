/**
 * Business-time arithmetic for SLAs, in an organization's IANA time zone.
 *
 * No date library: time-zone conversion uses the runtime's Intl database, so
 * daylight-saving changes and historical offsets are handled by the platform.
 * All inputs and outputs are UTC instants (Date); the schedule and holidays are
 * interpreted as LOCAL wall-clock times of the organization.
 */

export interface WorkingWindow {
  /** 0 = Sunday ... 6 = Saturday (local) */
  dayOfWeek: number;
  /** minutes after local midnight */
  startMinute: number;
  endMinute: number;
}

export interface BusinessCalendar {
  timeZone: string;
  windows: WorkingWindow[];
  /** Local calendar dates, "YYYY-MM-DD". */
  holidays: string[];
}

/** Monday–Friday 09:00–17:00, used when an organization has not configured hours. */
export const DEFAULT_WINDOWS: WorkingWindow[] = [1, 2, 3, 4, 5].map((d) => ({ dayOfWeek: d, startMinute: 540, endMinute: 1020 }));

const MINUTE = 60_000;
const DAY_MS = 86_400_000;
/** Upper bound on how far ahead we search (protects against an empty schedule). */
const MAX_DAYS = 3 * 366;

const formatterCache = new Map<string, Intl.DateTimeFormat>();
function formatter(timeZone: string): Intl.DateTimeFormat {
  let f = formatterCache.get(timeZone);
  if (!f) {
    f = new Intl.DateTimeFormat('en-US', {
      timeZone,
      hourCycle: 'h23',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });
    formatterCache.set(timeZone, f);
  }
  return f;
}

interface LocalParts {
  year: number;
  month: number; // 1-12
  day: number;
  hour: number;
  minute: number;
  second: number;
}

function localParts(utcMs: number, timeZone: string): LocalParts {
  const parts = formatter(timeZone).formatToParts(new Date(utcMs));
  const get = (t: string) => Number(parts.find((p) => p.type === t)!.value);
  return { year: get('year'), month: get('month'), day: get('day'), hour: get('hour'), minute: get('minute'), second: get('second') };
}

/** Offset of the zone from UTC at an instant, in minutes (e.g. +330 for Asia/Kolkata). */
export function zoneOffsetMinutes(utcMs: number, timeZone: string): number {
  const p = localParts(utcMs, timeZone);
  const asUtc = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
  return Math.round((asUtc - Math.floor(utcMs / 1000) * 1000) / MINUTE);
}

/**
 * UTC instant of a local wall-clock time. Two passes settle the offset around
 * DST changes. A wall time that does not exist (spring-forward gap) resolves
 * to the instant just after the gap; an ambiguous one (fall-back) to the first.
 */
export function wallTimeToUtc(year: number, month: number, day: number, minuteOfDay: number, timeZone: string): number {
  const naive = Date.UTC(year, month - 1, day, 0, minuteOfDay);
  let utc = naive - zoneOffsetMinutes(naive, timeZone) * MINUTE;
  utc = naive - zoneOffsetMinutes(utc, timeZone) * MINUTE;
  return utc;
}

const pad = (n: number) => String(n).padStart(2, '0');
const isoDate = (y: number, m: number, d: number) => `${y}-${pad(m)}-${pad(d)}`;

/** Iterates local calendar days starting with the local day containing `fromMs`. */
function* localDays(fromMs: number, timeZone: string) {
  const p = localParts(fromMs, timeZone);
  let cursor = Date.UTC(p.year, p.month - 1, p.day);
  for (let i = 0; i < MAX_DAYS; i++, cursor += DAY_MS) {
    const d = new Date(cursor);
    yield { year: d.getUTCFullYear(), month: d.getUTCMonth() + 1, day: d.getUTCDate(), dayOfWeek: d.getUTCDay() };
  }
}

/** Working intervals [start, end) in UTC ms for one local day. */
function intervalsFor(day: { year: number; month: number; day: number; dayOfWeek: number }, cal: BusinessCalendar, holidays: Set<string>) {
  if (holidays.has(isoDate(day.year, day.month, day.day))) return [];
  return cal.windows
    .filter((w) => w.dayOfWeek === day.dayOfWeek && w.endMinute > w.startMinute)
    .sort((a, b) => a.startMinute - b.startMinute)
    .map((w) => [
      wallTimeToUtc(day.year, day.month, day.day, w.startMinute, cal.timeZone),
      wallTimeToUtc(day.year, day.month, day.day, w.endMinute, cal.timeZone),
    ] as const);
}

function assertUsable(cal: BusinessCalendar) {
  if (!cal.windows.some((w) => w.endMinute > w.startMinute)) {
    throw new Error('Business calendar has no working time');
  }
}

/** The instant `minutes` business minutes after `start`. */
export function addBusinessMinutes(start: Date, minutes: number, cal: BusinessCalendar): Date {
  assertUsable(cal);
  if (minutes <= 0) return new Date(start);
  const holidays = new Set(cal.holidays);
  let remainingMs = minutes * MINUTE;
  const startMs = start.getTime();
  for (const day of localDays(startMs, cal.timeZone)) {
    for (const [open, close] of intervalsFor(day, cal, holidays)) {
      const from = Math.max(open, startMs);
      if (from >= close) continue;
      const available = close - from;
      if (remainingMs <= available) return new Date(from + remainingMs);
      remainingMs -= available;
    }
  }
  throw new Error('SLA target is too far in the future for the configured calendar');
}

/** Business minutes between two instants (0 if end <= start). */
export function businessMinutesBetween(start: Date, end: Date, cal: BusinessCalendar): number {
  assertUsable(cal);
  const startMs = start.getTime();
  const endMs = end.getTime();
  if (endMs <= startMs) return 0;
  const holidays = new Set(cal.holidays);
  let total = 0;
  for (const day of localDays(startMs, cal.timeZone)) {
    const intervals = intervalsFor(day, cal, holidays);
    for (const [open, close] of intervals) {
      const from = Math.max(open, startMs);
      const to = Math.min(close, endMs);
      if (to > from) total += to - from;
    }
    // Stop once the local day has passed the end instant.
    if (wallTimeToUtc(day.year, day.month, day.day, 0, cal.timeZone) > endMs) break;
  }
  return Math.round(total / MINUTE);
}
