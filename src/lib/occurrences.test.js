import { describe, it, expect } from 'vitest';
import { generateOccurrences, generateAll } from './occurrences.js';

/** A valid subscription with sane defaults; override per test. */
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

const dates = (occurrences) => occurrences.map((o) => o.dueDate);

describe('short months — the headline rule', () => {
  it('clamps to the last day of the month, without the clamp persisting', () => {
    // Anchor on the 31st. February clamps to the 28th, but MARCH MUST RETURN TO 31.
    // A stepping implementation (occurrence n from occurrence n-1) yields Mar 28 here.
    const got = generateOccurrences(sub({ anchor_date: '2026-01-31' }), {
      from: '2026-01-01',
      to: '2026-07-31',
    });
    expect(dates(got)).toEqual([
      '2026-01-31',
      '2026-02-28',
      '2026-03-31',
      '2026-04-30',
      '2026-05-31',
      '2026-06-30',
      '2026-07-31',
    ]);
  });

  it('clamps to Feb 29 in a leap year, then returns to 31', () => {
    const got = generateOccurrences(sub({ anchor_date: '2024-01-31' }), {
      from: '2024-01-01',
      to: '2024-03-31',
    });
    expect(dates(got)).toEqual(['2024-01-31', '2024-02-29', '2024-03-31']);
  });

  it('handles anchor days 29 and 30 independently of each other', () => {
    const anchor30 = generateOccurrences(sub({ anchor_date: '2026-01-30' }), {
      from: '2026-01-01',
      to: '2026-03-31',
    });
    expect(dates(anchor30)).toEqual(['2026-01-30', '2026-02-28', '2026-03-30']);

    const anchor29 = generateOccurrences(sub({ anchor_date: '2026-01-29' }), {
      from: '2026-01-01',
      to: '2026-03-31',
    });
    expect(dates(anchor29)).toEqual(['2026-01-29', '2026-02-28', '2026-03-29']);

    // Same anchor day, leap year: Feb 29 exists, so no clamp at all.
    const leap29 = generateOccurrences(sub({ anchor_date: '2024-01-29' }), {
      from: '2024-01-01',
      to: '2024-03-31',
    });
    expect(dates(leap29)).toEqual(['2024-01-29', '2024-02-29', '2024-03-29']);
  });

  it('does not clamp a mid-month anchor', () => {
    const got = generateOccurrences(sub({ anchor_date: '2026-01-15' }), {
      from: '2026-01-01',
      to: '2026-04-30',
    });
    expect(dates(got)).toEqual(['2026-01-15', '2026-02-15', '2026-03-15', '2026-04-15']);
  });
});

describe('yearly', () => {
  it('clamps a Feb 29 anchor in common years and returns to 29 in the next leap year', () => {
    const got = generateOccurrences(sub({ cycle: 'yearly', anchor_date: '2024-02-29' }), {
      from: '2024-01-01',
      to: '2028-12-31',
    });
    expect(dates(got)).toEqual([
      '2024-02-29',
      '2025-02-28',
      '2026-02-28',
      '2027-02-28',
      '2028-02-29', // back to the 29th — the clamp never stuck
    ]);
  });

  it('steps by exactly one year for a normal anchor', () => {
    const got = generateOccurrences(sub({ cycle: 'yearly', anchor_date: '2026-03-10' }), {
      from: '2026-01-01',
      to: '2029-01-01',
    });
    expect(dates(got)).toEqual(['2026-03-10', '2027-03-10', '2028-03-10']);
  });
});

describe('quarterly', () => {
  it('steps three months at a time and clamps only where needed', () => {
    const got = generateOccurrences(sub({ cycle: 'quarterly', anchor_date: '2025-11-30' }), {
      from: '2025-01-01',
      to: '2026-12-31',
    });
    // Feb clamps to 28; May must return to 30, not stay at 28.
    expect(dates(got)).toEqual(['2025-11-30', '2026-02-28', '2026-05-30', '2026-08-30', '2026-11-30']);
  });
});

describe('weekly', () => {
  it('produces dates exactly 7 days apart on the same weekday, across a month end', () => {
    const got = generateOccurrences(sub({ cycle: 'weekly', anchor_date: '2026-07-01' }), {
      from: '2026-07-01',
      to: '2026-08-01',
    });
    expect(dates(got)).toEqual(['2026-07-01', '2026-07-08', '2026-07-15', '2026-07-22', '2026-07-29']);
  });
});

describe('range windowing', () => {
  it('returns nothing for a range entirely before the anchor', () => {
    const got = generateOccurrences(sub({ anchor_date: '2026-06-01' }), {
      from: '2026-01-01',
      to: '2026-05-31',
    });
    expect(got).toEqual([]);
  });

  it('never generates before the anchor even when `from` is earlier', () => {
    const got = generateOccurrences(sub({ anchor_date: '2026-03-15' }), {
      from: '2020-01-01',
      to: '2026-05-31',
    });
    expect(dates(got)).toEqual(['2026-03-15', '2026-04-15', '2026-05-15']);
  });

  it('is inclusive at both ends of the range', () => {
    const got = generateOccurrences(sub({ anchor_date: '2026-01-15' }), {
      from: '2026-02-15', // exactly an occurrence
      to: '2026-04-15', // exactly an occurrence
    });
    expect(dates(got)).toEqual(['2026-02-15', '2026-03-15', '2026-04-15']);
  });

  it('returns nothing when the range is inverted', () => {
    const got = generateOccurrences(sub(), { from: '2026-05-01', to: '2026-01-01' });
    expect(got).toEqual([]);
  });
});

describe('seeking', () => {
  it('seeks analytically rather than iterating from the anchor', () => {
    const got = generateOccurrences(sub({ anchor_date: '2020-01-15' }), {
      from: '2026-07-01',
      to: '2026-07-31',
    });
    expect(dates(got)).toEqual(['2026-07-15']);
    // 78 months from Jan 2020 to Jul 2026. Asserting the index proves the result
    // came from the analytic seek and not from a loop that happened to land right.
    expect(got[0].index).toBe(78);
  });

  it('seeks correctly when clamping makes the estimate off by one', () => {
    // Anchor Jan 31, target Feb 28: the estimate says index 1, and occurrence 1
    // IS Feb 28 — but only because of the clamp. The walks must not overshoot.
    const got = generateOccurrences(sub({ anchor_date: '2026-01-31' }), {
      from: '2026-02-28',
      to: '2026-03-31',
    });
    expect(dates(got)).toEqual(['2026-02-28', '2026-03-31']);
    expect(got[0].index).toBe(1);
  });

  it('produces contiguous indices starting from the first in-range occurrence', () => {
    const got = generateOccurrences(sub({ anchor_date: '2026-01-15' }), {
      from: '2026-04-01',
      to: '2026-06-30',
    });
    expect(got.map((o) => o.index)).toEqual([3, 4, 5]);
  });
});

describe('removal', () => {
  it('stops at date_removed inclusive and keeps prior history', () => {
    const got = generateOccurrences(
      sub({ anchor_date: '2026-01-15', status: 'removed', date_removed: '2026-04-15' }),
      { from: '2026-01-01', to: '2026-12-31' },
    );
    // Apr 15 is the removal date AND a billing date: it stays.
    expect(dates(got)).toEqual(['2026-01-15', '2026-02-15', '2026-03-15', '2026-04-15']);
  });

  it('drops occurrences after a mid-cycle removal', () => {
    const got = generateOccurrences(
      sub({ anchor_date: '2026-01-15', status: 'removed', date_removed: '2026-03-20' }),
      { from: '2026-01-01', to: '2026-12-31' },
    );
    expect(dates(got)).toEqual(['2026-01-15', '2026-02-15', '2026-03-15']);
  });

  it('coerces a removed row with no removal date to `today`', () => {
    const got = generateOccurrences(
      sub({ anchor_date: '2026-01-15', status: 'removed', date_removed: null }),
      { from: '2026-01-01', to: '2026-12-31', today: '2026-03-20' },
    );
    expect(dates(got)).toEqual(['2026-01-15', '2026-02-15', '2026-03-15']);
  });

  it('throws rather than silently generating forever when that coercion is impossible', () => {
    expect(() =>
      generateOccurrences(sub({ status: 'removed', date_removed: null }), {
        from: '2026-01-01',
        to: '2026-12-31',
      }),
    ).toThrow(/date_removed/);
  });

  it('honours date_removed even when status was left active', () => {
    const got = generateOccurrences(
      sub({ anchor_date: '2026-01-15', status: 'active', date_removed: '2026-02-28' }),
      { from: '2026-01-01', to: '2026-12-31' },
    );
    expect(dates(got)).toEqual(['2026-01-15', '2026-02-15']);
  });
});

describe('drift and lead time', () => {
  it('derives earliestDueDate and topUpByDate without moving dueDate', () => {
    const [occ] = generateOccurrences(
      sub({ anchor_date: '2026-07-20', drift_tolerance_days: 3, lead_time_days: 2 }),
      { from: '2026-07-01', to: '2026-07-31' },
    );
    expect(occ.dueDate).toBe('2026-07-20'); // the calendar date is untouched by drift
    expect(occ.earliestDueDate).toBe('2026-07-17');
    expect(occ.topUpByDate).toBe('2026-07-15');
  });

  it('collapses earliestDueDate onto dueDate when drift is zero', () => {
    const [occ] = generateOccurrences(sub({ anchor_date: '2026-07-20', drift_tolerance_days: 0 }), {
      from: '2026-07-01',
      to: '2026-07-31',
    });
    expect(occ.earliestDueDate).toBe(occ.dueDate);
    expect(occ.topUpByDate).toBe(occ.dueDate);
  });

  it('lets drift cross a month boundary', () => {
    const [occ] = generateOccurrences(
      sub({ anchor_date: '2026-08-02', drift_tolerance_days: 5, lead_time_days: 0 }),
      { from: '2026-08-01', to: '2026-08-31' },
    );
    expect(occ.earliestDueDate).toBe('2026-07-28');
  });

  it('clamps negative and non-numeric drift/lead to zero rather than shifting forward', () => {
    const [occ] = generateOccurrences(
      sub({ anchor_date: '2026-07-20', drift_tolerance_days: -4, lead_time_days: '' }),
      { from: '2026-07-01', to: '2026-07-31' },
    );
    expect(occ.earliestDueDate).toBe('2026-07-20');
    expect(occ.topUpByDate).toBe('2026-07-20');
  });
});

describe('validation', () => {
  it('throws on an unknown cycle', () => {
    expect(() =>
      generateOccurrences(sub({ cycle: 'fortnightly' }), { from: '2026-01-01', to: '2026-12-31' }),
    ).toThrow(/cycle/);
  });

  it('throws on a malformed anchor date', () => {
    expect(() =>
      generateOccurrences(sub({ anchor_date: '2026-02-30' }), { from: '2026-01-01', to: '2026-12-31' }),
    ).toThrow(RangeError);
    expect(() =>
      generateOccurrences(sub({ anchor_date: '' }), { from: '2026-01-01', to: '2026-12-31' }),
    ).toThrow(RangeError);
  });

  it('throws on a subscription with no id', () => {
    expect(() =>
      generateOccurrences({ ...sub(), id: undefined }, { from: '2026-01-01', to: '2026-12-31' }),
    ).toThrow(TypeError);
  });
});

describe('occurrence payload', () => {
  it('carries the id, amount and cycle through', () => {
    const [occ] = generateOccurrences(sub({ id: 'netflix', expected_amount: 1450 }), {
      from: '2026-01-01',
      to: '2026-01-31',
    });
    expect(occ).toMatchObject({
      subscriptionId: 'netflix',
      expectedAmount: 1450,
      cycle: 'monthly',
      dueDate: '2026-01-15',
    });
  });
});

describe('generateAll', () => {
  it('merges subscriptions in date order, breaking ties by name', () => {
    const spotify = sub({ id: 'a', name: 'Spotify', anchor_date: '2026-01-20' });
    const netflix = sub({ id: 'b', name: 'Netflix', anchor_date: '2026-01-20' });
    const gym = sub({ id: 'c', name: 'Gym', anchor_date: '2026-01-05' });

    const got = generateAll([spotify, netflix, gym], { from: '2026-01-01', to: '2026-01-31' });
    expect(got.map((o) => [o.dueDate, o.subscriptionId])).toEqual([
      ['2026-01-05', 'c'],
      ['2026-01-20', 'b'], // Netflix before Spotify on the same day
      ['2026-01-20', 'a'],
    ]);
  });

  it('returns an empty list for no subscriptions', () => {
    expect(generateAll([], { from: '2026-01-01', to: '2026-01-31' })).toEqual([]);
  });
});
