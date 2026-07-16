/**
 * The Apps Script backend cannot import the client bundle, so `Code.gs` carries its
 * own copy of the occurrence maths for `freezeHistory`.
 *
 * Duplicated logic drifts. Here that drift is not cosmetic: a frozen row is keyed by
 * `cycle_date`, and a `cycle_date` the client engine never generates becomes an
 * orphan — an override that silently disappears from the UI rather than erroring.
 *
 * So this suite loads the real Code.gs, evaluates it, and holds the two
 * implementations to the same answers.
 */
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { generateOccurrences } from './occurrences.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const CODE_GS = path.join(here, '..', '..', 'apps-script', 'Code.gs');

/**
 * Evaluate Code.gs and lift out its pure helpers. Top-level in Code.gs is only
 * `var` and function declarations, so nothing touches the Apps Script globals until
 * a handler is called — which this never does.
 */
function loadServer() {
  const source = fs.readFileSync(CODE_GS, 'utf8');
  const factory = new Function(
    `${source}\nreturn { occurrencesBetween, clampedMonthShift, daysInMonth, isLeap, formatParts, parseISOParts };`,
  );
  return factory();
}

const server = loadServer();

function sub(overrides = {}) {
  return {
    id: 'sub-1',
    name: 'Test',
    expected_amount: 1000,
    currency: 'PKR',
    cycle: 'monthly',
    anchor_date: '2026-01-15',
    lead_time_days: 0,
    buffer_pct: 5,
    drift_tolerance_days: 0,
    status: 'active',
    date_added: '2026-01-01',
    date_removed: null,
    ...overrides,
  };
}

describe('Code.gs loads', () => {
  it('evaluates without touching the Apps Script globals', () => {
    expect(typeof server.occurrencesBetween).toBe('function');
  });
});

describe('server calendar primitives match the client', () => {
  it('agrees on leap years', () => {
    for (const y of [1900, 2000, 2023, 2024, 2025, 2026, 2028, 2100]) {
      expect(server.isLeap(y)).toBe((y % 4 === 0 && y % 100 !== 0) || y % 400 === 0);
    }
  });

  it('agrees on month lengths including February', () => {
    expect(server.daysInMonth(2024, 2)).toBe(29);
    expect(server.daysInMonth(2025, 2)).toBe(28);
    expect(server.daysInMonth(2100, 2)).toBe(28);
    expect(server.daysInMonth(2000, 2)).toBe(29);
    expect(server.daysInMonth(2026, 4)).toBe(30);
  });

  it('applies the same short-month clamp without letting it persist', () => {
    const anchor = server.parseISOParts('2026-01-31');
    expect(server.formatParts(server.clampedMonthShift(anchor, 1))).toBe('2026-02-28');
    // The rule that matters: March comes from the anchor, so it returns to 31.
    expect(server.formatParts(server.clampedMonthShift(anchor, 2))).toBe('2026-03-31');
  });
});

describe('occurrencesBetween matches generateOccurrences', () => {
  const cases = [
    { label: 'monthly, mid-month anchor', s: sub({ anchor_date: '2026-01-15' }) },
    { label: 'monthly, 31st anchor (short-month chain)', s: sub({ anchor_date: '2026-01-31' }) },
    { label: 'monthly, 30th anchor', s: sub({ anchor_date: '2026-01-30' }) },
    { label: 'monthly, 29th anchor', s: sub({ anchor_date: '2026-01-29' }) },
    { label: 'monthly, 31st anchor in a leap year', s: sub({ anchor_date: '2024-01-31' }) },
    { label: 'weekly', s: sub({ cycle: 'weekly', anchor_date: '2026-01-07' }) },
    { label: 'weekly across a year boundary', s: sub({ cycle: 'weekly', anchor_date: '2025-12-29' }) },
    { label: 'quarterly, 30th anchor', s: sub({ cycle: 'quarterly', anchor_date: '2025-11-30' }) },
    { label: 'quarterly, 31st anchor', s: sub({ cycle: 'quarterly', anchor_date: '2025-08-31' }) },
    { label: 'yearly', s: sub({ cycle: 'yearly', anchor_date: '2024-03-10' }) },
    { label: 'yearly, leap-day anchor', s: sub({ cycle: 'yearly', anchor_date: '2024-02-29' }) },
  ];

  const from = '2024-01-01';
  const to = '2029-12-31';

  for (const { label, s } of cases) {
    it(`agrees for ${label}`, () => {
      const client = generateOccurrences(s, { from, to }).map((o) => o.dueDate);
      const serverDates = server.occurrencesBetween(s, from, to);
      expect(serverDates).toEqual(client);
      expect(serverDates.length).toBeGreaterThan(0);
    });
  }

  it('agrees when the window starts after the anchor', () => {
    const s = sub({ anchor_date: '2020-01-31' });
    const client = generateOccurrences(s, { from: '2026-07-01', to: '2026-12-31' }).map((o) => o.dueDate);
    expect(server.occurrencesBetween(s, '2026-07-01', '2026-12-31')).toEqual(client);
  });

  it('agrees that nothing exists before the anchor', () => {
    const s = sub({ anchor_date: '2026-06-01' });
    expect(server.occurrencesBetween(s, '2026-01-01', '2026-05-31')).toEqual([]);
    expect(generateOccurrences(s, { from: '2026-01-01', to: '2026-05-31' })).toEqual([]);
  });

  it('agrees across every anchor day of a long month', () => {
    // Exhaustive over the days most likely to expose a clamp difference.
    for (let day = 26; day <= 31; day++) {
      const iso = `2026-01-${day}`;
      const s = sub({ anchor_date: iso });
      const client = generateOccurrences(s, { from: '2026-01-01', to: '2027-12-31' }).map((o) => o.dueDate);
      expect(server.occurrencesBetween(s, '2026-01-01', '2027-12-31')).toEqual(client);
    }
  });
});
