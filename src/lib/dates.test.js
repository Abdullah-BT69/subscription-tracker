import { describe, it, expect } from 'vitest';
import {
  parseISO,
  formatISO,
  isLeap,
  daysInMonth,
  addDaysCivil,
  clampedMonthShift,
  daysBetweenCivil,
  compareISO,
  addDaysISO,
  daysBetweenISO,
  mondayIndex,
  todayISO,
} from './dates.js';

describe('parseISO', () => {
  // The reference app (QazaTracker.jsx:34) does `new Date('2026-07-03')`, which is
  // UTC midnight and renders as Jul 2 west of Greenwich. This suite runs under
  // TZ=Pacific/Kiritimati (UTC+14) by default so any such regression fails loudly.
  it('parses a bare date string to the same civil date regardless of timezone', () => {
    expect(parseISO('2026-07-03')).toEqual({ y: 2026, m: 7, d: 3 });
  });

  it('parses dates at both ends of the year', () => {
    expect(parseISO('2026-01-01')).toEqual({ y: 2026, m: 1, d: 1 });
    expect(parseISO('2026-12-31')).toEqual({ y: 2026, m: 12, d: 31 });
  });

  it('accepts Feb 29 in a leap year', () => {
    expect(parseISO('2024-02-29')).toEqual({ y: 2024, m: 2, d: 29 });
  });

  it('rejects Feb 29 in a non-leap year', () => {
    expect(() => parseISO('2026-02-29')).toThrow(RangeError);
  });

  it('rejects malformed, unpadded, and non-string input', () => {
    expect(() => parseISO('2026-7-3')).toThrow(RangeError);
    expect(() => parseISO('2026-07-03T00:00:00Z')).toThrow(RangeError);
    expect(() => parseISO('')).toThrow(RangeError);
    expect(() => parseISO('2026-13-01')).toThrow(RangeError);
    expect(() => parseISO('2026-00-01')).toThrow(RangeError);
    expect(() => parseISO('2026-04-31')).toThrow(RangeError);
    expect(() => parseISO(null)).toThrow(TypeError);
    expect(() => parseISO(20260703)).toThrow(TypeError);
  });
});

describe('formatISO', () => {
  it('zero-pads every field (compareISO correctness depends on this)', () => {
    expect(formatISO({ y: 2026, m: 1, d: 5 })).toBe('2026-01-05');
    expect(formatISO({ y: 999, m: 12, d: 31 })).toBe('0999-12-31');
  });

  it('round-trips with parseISO', () => {
    for (const s of ['2026-07-03', '2024-02-29', '2000-01-01', '2100-12-31']) {
      expect(formatISO(parseISO(s))).toBe(s);
    }
  });
});

describe('isLeap / daysInMonth', () => {
  it('applies the 4/100/400 rules', () => {
    expect(isLeap(2024)).toBe(true);
    expect(isLeap(2025)).toBe(false);
    expect(isLeap(1900)).toBe(false); // divisible by 100, not 400
    expect(isLeap(2000)).toBe(true); // divisible by 400
    expect(isLeap(2100)).toBe(false);
  });

  it('returns correct February lengths across the century rules', () => {
    expect(daysInMonth(2024, 2)).toBe(29);
    expect(daysInMonth(2025, 2)).toBe(28);
    expect(daysInMonth(2100, 2)).toBe(28);
    expect(daysInMonth(2000, 2)).toBe(29);
  });

  it('returns correct lengths for 30- and 31-day months', () => {
    expect(daysInMonth(2026, 4)).toBe(30);
    expect(daysInMonth(2026, 1)).toBe(31);
    expect(daysInMonth(2026, 12)).toBe(31);
  });

  it('rejects an out-of-range month', () => {
    expect(() => daysInMonth(2026, 0)).toThrow(RangeError);
    expect(() => daysInMonth(2026, 13)).toThrow(RangeError);
  });
});

describe('addDaysCivil', () => {
  it('crosses a month boundary', () => {
    expect(addDaysCivil({ y: 2026, m: 1, d: 31 }, 1)).toEqual({ y: 2026, m: 2, d: 1 });
  });

  it('crosses a year boundary in both directions', () => {
    expect(addDaysCivil({ y: 2026, m: 12, d: 31 }, 1)).toEqual({ y: 2027, m: 1, d: 1 });
    expect(addDaysCivil({ y: 2026, m: 1, d: 1 }, -1)).toEqual({ y: 2025, m: 12, d: 31 });
  });

  it('crosses Feb 29 in a leap year', () => {
    expect(addDaysCivil({ y: 2024, m: 2, d: 28 }, 1)).toEqual({ y: 2024, m: 2, d: 29 });
    expect(addDaysCivil({ y: 2024, m: 2, d: 28 }, 2)).toEqual({ y: 2024, m: 3, d: 1 });
    // Non-leap: Feb 28 -> Mar 1 directly.
    expect(addDaysCivil({ y: 2026, m: 2, d: 28 }, 1)).toEqual({ y: 2026, m: 3, d: 1 });
  });

  it('is the identity for n = 0', () => {
    expect(addDaysCivil({ y: 2026, m: 7, d: 17 }, 0)).toEqual({ y: 2026, m: 7, d: 17 });
  });

  it('handles large offsets', () => {
    expect(addDaysCivil({ y: 2026, m: 1, d: 1 }, 365)).toEqual({ y: 2027, m: 1, d: 1 });
    expect(addDaysCivil({ y: 2024, m: 1, d: 1 }, 366)).toEqual({ y: 2025, m: 1, d: 1 }); // leap
  });
});

describe('daysBetweenCivil', () => {
  it('is signed and antisymmetric', () => {
    const a = { y: 2026, m: 7, d: 1 };
    const b = { y: 2026, m: 7, d: 20 };
    expect(daysBetweenCivil(a, b)).toBe(19);
    expect(daysBetweenCivil(b, a)).toBe(-19);
    expect(daysBetweenCivil(a, a)).toBe(0);
  });

  it('counts a leap year as 366 days', () => {
    expect(daysBetweenCivil({ y: 2024, m: 1, d: 1 }, { y: 2025, m: 1, d: 1 })).toBe(366);
    expect(daysBetweenCivil({ y: 2025, m: 1, d: 1 }, { y: 2026, m: 1, d: 1 })).toBe(365);
  });

  it('is consistent with addDaysCivil over a long span', () => {
    const a = { y: 2020, m: 1, d: 15 };
    const b = { y: 2026, m: 7, d: 15 };
    expect(addDaysCivil(a, daysBetweenCivil(a, b))).toEqual(b);
  });
});

describe('clampedMonthShift', () => {
  it('clamps to the last day when the anchor day does not exist', () => {
    expect(clampedMonthShift({ y: 2026, m: 1, d: 31 }, 1)).toEqual({ y: 2026, m: 2, d: 28 });
    expect(clampedMonthShift({ y: 2024, m: 1, d: 31 }, 1)).toEqual({ y: 2024, m: 2, d: 29 });
  });

  it('never lets a clamp persist — the original day is restored when it fits', () => {
    // The headline rule: Jan 31 + 2 months is Mar 31, not Mar 28.
    expect(clampedMonthShift({ y: 2026, m: 1, d: 31 }, 2)).toEqual({ y: 2026, m: 3, d: 31 });
  });

  it('crosses a year boundary', () => {
    expect(clampedMonthShift({ y: 2026, m: 12, d: 15 }, 1)).toEqual({ y: 2027, m: 1, d: 15 });
    expect(clampedMonthShift({ y: 2026, m: 1, d: 15 }, 12)).toEqual({ y: 2027, m: 1, d: 15 });
  });

  it('uses floor-mod so negative offsets work', () => {
    expect(clampedMonthShift({ y: 2026, m: 1, d: 15 }, -1)).toEqual({ y: 2025, m: 12, d: 15 });
    expect(clampedMonthShift({ y: 2026, m: 3, d: 31 }, -1)).toEqual({ y: 2026, m: 2, d: 28 });
    expect(clampedMonthShift({ y: 2026, m: 1, d: 15 }, -13)).toEqual({ y: 2024, m: 12, d: 15 });
  });

  it('is the identity for 0 months', () => {
    expect(clampedMonthShift({ y: 2026, m: 7, d: 17 }, 0)).toEqual({ y: 2026, m: 7, d: 17 });
  });
});

describe('mondayIndex', () => {
  it('maps known weekdays with Monday as 0', () => {
    expect(mondayIndex('2026-07-13')).toBe(0); // Monday
    expect(mondayIndex('2026-07-17')).toBe(4); // Friday
    expect(mondayIndex('2026-07-19')).toBe(6); // Sunday
    expect(mondayIndex('1970-01-01')).toBe(3); // the epoch was a Thursday
  });

  it('advances by one per day and wraps after Sunday', () => {
    const week = ['2026-07-13', '2026-07-14', '2026-07-15', '2026-07-16', '2026-07-17', '2026-07-18', '2026-07-19'];
    expect(week.map(mondayIndex)).toEqual([0, 1, 2, 3, 4, 5, 6]);
    expect(mondayIndex('2026-07-20')).toBe(0); // wraps back to Monday
  });

  it('stays correct across a leap day and far from the epoch', () => {
    expect(mondayIndex('2024-02-28')).toBe(2); // Wednesday
    expect(mondayIndex('2024-02-29')).toBe(3); // Thursday
    expect(mondayIndex('2024-03-01')).toBe(4); // Friday
    expect(mondayIndex('1900-01-01')).toBe(0); // Monday
    expect(mondayIndex('2100-01-01')).toBe(4); // Friday
  });

  it('agrees with the platform Date for a full year, using local construction', () => {
    // new Date(y, m, d) is local, so getDay() is safe here; the point is that
    // mondayIndex reaches the same answer without ever touching Date.
    for (let i = 0; i < 365; i++) {
      const probe = new Date(2026, 0, 1 + i);
      const iso = formatISO({ y: probe.getFullYear(), m: probe.getMonth() + 1, d: probe.getDate() });
      const expected = (probe.getDay() + 6) % 7; // Sunday=0 -> Monday=0
      expect(mondayIndex(iso)).toBe(expected);
    }
  });
});

describe('compareISO', () => {
  it('orders dates chronologically', () => {
    expect(compareISO('2026-01-05', '2026-01-06')).toBeLessThan(0);
    expect(compareISO('2026-01-06', '2026-01-05')).toBeGreaterThan(0);
    expect(compareISO('2026-01-05', '2026-01-05')).toBe(0);
  });

  it('orders correctly across month and year boundaries', () => {
    expect(compareISO('2026-09-30', '2026-10-01')).toBeLessThan(0);
    expect(compareISO('2026-12-31', '2027-01-01')).toBeLessThan(0);
  });

  it('sorts an array chronologically', () => {
    const input = ['2026-10-01', '2026-01-05', '2026-02-28', '2025-12-31'];
    expect([...input].sort(compareISO)).toEqual([
      '2025-12-31',
      '2026-01-05',
      '2026-02-28',
      '2026-10-01',
    ]);
  });
});

describe('ISO convenience wrappers', () => {
  it('addDaysISO round-trips through strings', () => {
    expect(addDaysISO('2026-07-20', -3)).toBe('2026-07-17');
    expect(addDaysISO('2026-08-02', -5)).toBe('2026-07-28');
    expect(addDaysISO('2026-03-01', -1)).toBe('2026-02-28');
    expect(addDaysISO('2024-03-01', -1)).toBe('2024-02-29');
  });

  it('daysBetweenISO matches the civil version', () => {
    expect(daysBetweenISO('2026-07-01', '2026-07-20')).toBe(19);
  });
});

describe('todayISO', () => {
  // These pin the local-vs-UTC distinction. Under a UTC+5 offset, any
  // toISOString()-based implementation reports the previous day before 05:00.
  it('reports the local civil date just after local midnight', () => {
    const now = new Date('2026-07-18T00:30:00+05:00'); // 2026-07-17T19:30Z
    expect(todayISO(now)).toBe(formatISO({ y: now.getFullYear(), m: now.getMonth() + 1, d: now.getDate() }));
  });

  it('reports the local civil date just before local midnight', () => {
    const now = new Date('2026-07-17T23:59:00+05:00');
    expect(todayISO(now)).toBe(formatISO({ y: now.getFullYear(), m: now.getMonth() + 1, d: now.getDate() }));
  });

  it('agrees with the local-time getters, not with toISOString', () => {
    // An instant only straddles local midnight on one side, and which side depends
    // on the sign of the offset: an east-of-Greenwich zone diverges from UTC early
    // in the local day, a west-of-Greenwich zone late in it. Probe both, so the
    // assertion holds in any zone rather than only the one the author had in mind.
    const early = new Date(2026, 6, 17, 1, 0, 0); // 01:00 local
    const late = new Date(2026, 6, 17, 23, 0, 0); // 23:00 local

    for (const now of [early, late]) {
      const local = formatISO({ y: now.getFullYear(), m: now.getMonth() + 1, d: now.getDate() });
      expect(todayISO(now)).toBe(local);
    }

    // Outside UTC, exactly one of the two probes lands on a different UTC day.
    // That divergence is the bug this module exists to prevent, so assert a
    // toISOString-based implementation would actually have been caught.
    if (early.getTimezoneOffset() !== 0 || late.getTimezoneOffset() !== 0) {
      const divergences = [early, late].filter(
        (now) => todayISO(now) !== now.toISOString().slice(0, 10),
      );
      expect(divergences).toHaveLength(1);
    }
  });

  it('produces a well-formed, parseable date for the real clock', () => {
    expect(() => parseISO(todayISO())).not.toThrow();
  });
});
