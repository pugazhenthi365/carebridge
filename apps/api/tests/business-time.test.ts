import { describe, expect, it } from 'vitest';
import {
  addBusinessMinutes,
  businessMinutesBetween,
  DEFAULT_WINDOWS,
  wallTimeToUtc,
  zoneOffsetMinutes,
  type BusinessCalendar,
} from '../src/lib/business-time';

const kolkata: BusinessCalendar = { timeZone: 'Asia/Kolkata', windows: DEFAULT_WINDOWS, holidays: [] };
const iso = (d: Date) => d.toISOString();

describe('time-zone conversion', () => {
  it('knows fixed and DST offsets', () => {
    expect(zoneOffsetMinutes(Date.UTC(2026, 0, 15), 'Asia/Kolkata')).toBe(330);
    expect(zoneOffsetMinutes(Date.UTC(2026, 0, 15), 'America/New_York')).toBe(-300);
    expect(zoneOffsetMinutes(Date.UTC(2026, 6, 15), 'America/New_York')).toBe(-240);
  });

  it('converts local wall time to UTC, including across DST', () => {
    expect(iso(new Date(wallTimeToUtc(2026, 12, 21, 540, 'Asia/Kolkata')))).toBe('2026-12-21T03:30:00.000Z');
    expect(iso(new Date(wallTimeToUtc(2026, 3, 6, 540, 'America/New_York')))).toBe('2026-03-06T14:00:00.000Z'); // EST
    expect(iso(new Date(wallTimeToUtc(2026, 3, 9, 540, 'America/New_York')))).toBe('2026-03-09T13:00:00.000Z'); // EDT
  });
});

describe('addBusinessMinutes', () => {
  it('adds within the same working day', () => {
    // Mon 21 Dec 2026, 10:00 IST
    const start = new Date('2026-12-21T04:30:00Z');
    expect(iso(addBusinessMinutes(start, 60, kolkata))).toBe('2026-12-21T05:30:00.000Z'); // 11:00 IST
  });

  it('rolls over closing time into the next working day', () => {
    // Mon 16:30 IST + 60 business minutes => Tue 09:30 IST
    const start = new Date('2026-12-21T11:00:00Z');
    expect(iso(addBusinessMinutes(start, 60, kolkata))).toBe('2026-12-22T04:00:00.000Z');
  });

  it('starts the clock at opening time when created out of hours, and skips weekends', () => {
    // Fri 25 Dec 2026 20:00 IST -> next working time Mon 28 Dec 09:00 IST, +30 min
    const start = new Date('2026-12-25T14:30:00Z');
    expect(iso(addBusinessMinutes(start, 30, kolkata))).toBe('2026-12-28T04:00:00.000Z');
  });

  it('skips holidays', () => {
    const cal = { ...kolkata, holidays: ['2026-12-28'] };
    const start = new Date('2026-12-25T14:30:00Z');
    expect(iso(addBusinessMinutes(start, 30, cal))).toBe('2026-12-29T04:00:00.000Z');
  });

  it('handles a full multi-day target (8h/day)', () => {
    // Mon 09:00 IST + 2 business days (960 min) => Tue 17:00 IST
    const start = new Date('2026-12-21T03:30:00Z');
    expect(iso(addBusinessMinutes(start, 960, kolkata))).toBe('2026-12-22T11:30:00.000Z');
  });

  it('is correct across a daylight-saving change', () => {
    const ny: BusinessCalendar = { timeZone: 'America/New_York', windows: DEFAULT_WINDOWS, holidays: [] };
    // Fri 6 Mar 2026 16:00 EST + 120 min => Mon 9 Mar 10:00 EDT (clocks changed on Sunday)
    const start = new Date('2026-03-06T21:00:00Z');
    expect(iso(addBusinessMinutes(start, 120, ny))).toBe('2026-03-09T14:00:00.000Z');
  });

  it('supports split shifts and 24x7 calendars', () => {
    const split: BusinessCalendar = {
      timeZone: 'UTC',
      windows: [
        { dayOfWeek: 1, startMinute: 540, endMinute: 720 },
        { dayOfWeek: 1, startMinute: 780, endMinute: 1020 },
      ],
      holidays: [],
    };
    // Mon 21 Dec 2026 11:30 UTC + 60 => 30 before lunch, 30 after => 13:30
    expect(iso(addBusinessMinutes(new Date('2026-12-21T11:30:00Z'), 60, split))).toBe('2026-12-21T13:30:00.000Z');
    const always: BusinessCalendar = { timeZone: 'UTC', windows: [0, 1, 2, 3, 4, 5, 6].map((d) => ({ dayOfWeek: d, startMinute: 0, endMinute: 1440 })), holidays: [] };
    expect(iso(addBusinessMinutes(new Date('2026-12-26T23:00:00Z'), 120, always))).toBe('2026-12-27T01:00:00.000Z');
  });

  it('refuses a calendar with no working time', () => {
    expect(() => addBusinessMinutes(new Date(), 10, { timeZone: 'UTC', windows: [], holidays: [] })).toThrow();
  });
});

describe('businessMinutesBetween', () => {
  it('counts only working time', () => {
    // Fri 16:00 IST -> Mon 10:00 IST = 60 (Fri) + 60 (Mon)
    expect(businessMinutesBetween(new Date('2026-12-25T10:30:00Z'), new Date('2026-12-28T04:30:00Z'), kolkata)).toBe(120);
    expect(businessMinutesBetween(new Date('2026-12-26T04:30:00Z'), new Date('2026-12-26T10:30:00Z'), kolkata)).toBe(0); // Saturday
    expect(businessMinutesBetween(new Date('2026-12-28T04:30:00Z'), new Date('2026-12-25T10:30:00Z'), kolkata)).toBe(0);
  });

  it('is the inverse of addBusinessMinutes', () => {
    const start = new Date('2026-12-23T08:17:00Z');
    for (const m of [1, 59, 480, 1234, 5000]) {
      const end = addBusinessMinutes(start, m, kolkata);
      expect(businessMinutesBetween(start, end, kolkata)).toBe(m);
    }
  });
});
