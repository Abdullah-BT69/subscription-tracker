import { describe, it, expect } from 'vitest';
import { computeTopUp, withBuffer, findNextDue } from './summary.js';

const TODAY = '2026-07-17';

function sub(overrides = {}) {
  return {
    id: 'sub-1',
    name: 'Netflix',
    expected_amount: 1000,
    currency: 'PKR',
    cycle: 'monthly',
    anchor_date: '2026-07-20',
    lead_time_days: 0,
    buffer_pct: 5,
    drift_tolerance_days: 0,
    status: 'active',
    date_added: '2026-01-01',
    date_removed: null,
    ...overrides,
  };
}

describe('withBuffer', () => {
  it('treats buffer_pct as a PERCENT, not a multiplier', () => {
    // The spec's literal formula, expected_amount * (1 + buffer_pct), yields 6000.
    // This assertion is the whole reason this function exists separately.
    expect(withBuffer(1000, 5)).toBe(1050);
    expect(withBuffer(1000, 5)).not.toBe(6000);
  });

  it('handles 0 and 100 percent', () => {
    expect(withBuffer(1000, 0)).toBe(1000);
    expect(withBuffer(1000, 100)).toBe(2000);
  });

  it('treats blank, negative and non-numeric buffers as zero', () => {
    expect(withBuffer(1000, '')).toBe(1000);
    expect(withBuffer(1000, -5)).toBe(1000);
    expect(withBuffer(1000, null)).toBe(1000);
    expect(withBuffer(1000, 'abc')).toBe(1000);
  });
});

describe('computeTopUp — the buffered total', () => {
  it('applies the percentage buffer to the total', () => {
    const got = computeTopUp([sub({ anchor_date: '2026-07-20' })], [], TODAY);
    expect(got.total).toBe(1050);
    expect(got.total).not.toBe(6000);
  });

  it('sums several subscriptions inside the horizon', () => {
    const got = computeTopUp(
      [
        sub({ id: 'a', name: 'A', anchor_date: '2026-07-18', expected_amount: 1000, buffer_pct: 5 }),
        sub({ id: 'b', name: 'B', anchor_date: '2026-07-21', expected_amount: 500, buffer_pct: 10 }),
      ],
      [],
      TODAY,
    );
    expect(got.total).toBe(1050 + 550);
  });

  it('returns zero for an empty horizon', () => {
    const got = computeTopUp([sub({ anchor_date: '2026-09-20' })], [], TODAY);
    expect(got.total).toBe(0);
    expect(got.nearest).toBeNull();
    expect(got.topUpByDate).toBeNull();
    expect(got.included).toEqual([]);
  });

  it('handles no subscriptions at all', () => {
    const got = computeTopUp([], [], TODAY);
    expect(got.total).toBe(0);
    expect(got.nearest).toBeNull();
  });

  it('requires today', () => {
    expect(() => computeTopUp([sub()], [])).toThrow(TypeError);
  });
});

describe('computeTopUp — horizon membership', () => {
  it('excludes an occurrence beyond the horizon', () => {
    // due today+9, no drift
    const got = computeTopUp([sub({ anchor_date: '2026-07-26' })], [], TODAY);
    expect(got.included).toEqual([]);
  });

  it('includes the far edge of the horizon', () => {
    const got = computeTopUp([sub({ anchor_date: '2026-07-24' })], [], TODAY); // today+7
    expect(got.included).toHaveLength(1);
  });

  it('uses earliestDueDate for membership, so drift pulls a charge into the horizon', () => {
    // Due today+8 — outside a 7-day horizon — but the biller may take it 2 days
    // early, which puts the money at risk inside the window.
    const got = computeTopUp([sub({ anchor_date: '2026-07-25', drift_tolerance_days: 2 })], [], TODAY);
    expect(got.included).toHaveLength(1);
    expect(got.included[0].earliestDueDate).toBe('2026-07-23');
  });

  it('counts a weekly subscription twice when it bills twice in the window', () => {
    // Correct, not a bug: two charges in seven days need two charges' worth of money.
    // Anchored on today so both the +0 and +7 charges fall inside the horizon.
    const got = computeTopUp(
      [sub({ cycle: 'weekly', anchor_date: TODAY, expected_amount: 100, buffer_pct: 0 })],
      [],
      TODAY,
    );
    expect(got.included.map((o) => o.dueDate)).toEqual(['2026-07-17', '2026-07-24']);
    expect(got.total).toBe(200);
  });

  it('excludes a weekly charge that falls just past the horizon', () => {
    // Anchored tomorrow, so the second charge is 8 days out — outside a 7-day window.
    const got = computeTopUp(
      [sub({ cycle: 'weekly', anchor_date: '2026-07-18', expected_amount: 100, buffer_pct: 0 })],
      [],
      TODAY,
    );
    expect(got.included.map((o) => o.dueDate)).toEqual(['2026-07-18']);
  });

  it('respects a custom horizon', () => {
    const got = computeTopUp([sub({ anchor_date: '2026-08-10' })], [], TODAY, 30);
    expect(got.included).toHaveLength(1);
  });

  it('ignores occurrences before today', () => {
    const got = computeTopUp([sub({ anchor_date: '2026-07-10' })], [], TODAY);
    expect(got.included.every((o) => o.dueDate >= TODAY)).toBe(true);
  });
});

describe('computeTopUp — the deadline', () => {
  it('subtracts lead time and drift from the due date', () => {
    const got = computeTopUp(
      [sub({ anchor_date: '2026-07-23', drift_tolerance_days: 3, lead_time_days: 2 })],
      [],
      TODAY,
    );
    expect(got.topUpByDate).toBe('2026-07-18'); // 23 - 3 drift - 2 lead
    expect(got.overdue).toBe(false);
  });

  it('reports the raw, unclamped deadline on the occurrence itself', () => {
    // The clamp is a presentation decision for the summary headline; the
    // occurrence keeps the true arithmetic so the detail view can explain it.
    const got = computeTopUp(
      [sub({ anchor_date: '2026-07-20', drift_tolerance_days: 3, lead_time_days: 2 })],
      [],
      TODAY,
    );
    expect(got.included[0].topUpByDate).toBe('2026-07-15'); // 20 - 3 - 2, already past
    expect(got.topUpByDate).toBe(TODAY); // headline clamps
    expect(got.overdue).toBe(true);
  });

  it('takes the minimum deadline across occurrences, not the nearest due date', () => {
    // The nearest charge (in 1 day, no lead time) needs money on the 18th.
    // The FAR charge (in 7 days, 14-day lead) needed it a week ago. An
    // implementation that just reads the nearest occurrence returns 2026-07-18.
    const near = sub({ id: 'near', name: 'Near', anchor_date: '2026-07-18', lead_time_days: 0 });
    const far = sub({ id: 'far', name: 'Far', anchor_date: '2026-07-24', lead_time_days: 14 });
    const got = computeTopUp([near, far], [], TODAY);
    expect(got.topUpByDate).not.toBe('2026-07-18');
    expect(got.overdue).toBe(true);
    expect(got.topUpByDate).toBe(TODAY); // clamped: the real deadline (07-10) has passed
  });

  it('clamps a past deadline to today and flags it overdue', () => {
    const got = computeTopUp([sub({ anchor_date: '2026-07-20', lead_time_days: 30 })], [], TODAY);
    expect(got.overdue).toBe(true);
    expect(got.topUpByDate).toBe(TODAY);
  });

  it('is not overdue when the deadline is still ahead', () => {
    const got = computeTopUp([sub({ anchor_date: '2026-07-22', lead_time_days: 2 })], [], TODAY);
    expect(got.overdue).toBe(false);
    expect(got.topUpByDate).toBe('2026-07-20');
  });
});

describe('computeTopUp — overrides', () => {
  it('excludes a future cycle marked skipped', () => {
    const got = computeTopUp(
      [sub({ anchor_date: '2026-07-20' })],
      [{ subscription_id: 'sub-1', cycle_date: '2026-07-20', status: 'skipped' }],
      TODAY,
    );
    expect(got.total).toBe(0);
    expect(got.included).toEqual([]);
  });

  it('excludes a cycle already confirmed paid', () => {
    const got = computeTopUp(
      [sub({ anchor_date: '2026-07-20' })],
      [{ subscription_id: 'sub-1', cycle_date: '2026-07-20', status: 'paid' }],
      TODAY,
    );
    expect(got.total).toBe(0);
  });

  it('still requires money for a cycle marked failed', () => {
    const got = computeTopUp(
      [sub({ anchor_date: '2026-07-20' })],
      [{ subscription_id: 'sub-1', cycle_date: '2026-07-20', status: 'failed' }],
      TODAY,
    );
    expect(got.total).toBe(1050);
  });

  it('does not buffer a known actual amount', () => {
    // The buffer covers uncertainty in an estimate. An actual is a fact, and
    // padding it would overstate the top-up.
    const got = computeTopUp(
      [sub({ anchor_date: '2026-07-20' })],
      [{ subscription_id: 'sub-1', cycle_date: '2026-07-20', status: 'failed', actual_amount: 2000 }],
      TODAY,
    );
    expect(got.total).toBe(2000);
    expect(got.total).not.toBe(2100);
  });
});

describe('computeTopUp — removed subscriptions', () => {
  it('excludes a subscription removed before the horizon', () => {
    const got = computeTopUp(
      [sub({ anchor_date: '2026-07-20', status: 'removed', date_removed: '2026-07-01' })],
      [],
      TODAY,
    );
    expect(got.total).toBe(0);
  });
});

describe('computeTopUp — currency safety', () => {
  it('refuses to sum mixed currencies rather than reporting a wrong number', () => {
    expect(() =>
      computeTopUp([sub(), sub({ id: 'usd', currency: 'USD' })], [], TODAY),
    ).toThrow(/USD/);
  });

  it('ignores the currency of a removed subscription', () => {
    expect(() =>
      computeTopUp([sub(), sub({ id: 'usd', currency: 'USD', status: 'removed', date_removed: '2026-01-01' })], [], TODAY),
    ).not.toThrow();
  });
});

describe('computeTopUp — nearest', () => {
  it('names the soonest charge in the horizon', () => {
    const got = computeTopUp(
      [
        sub({ id: 'a', name: 'Later', anchor_date: '2026-07-22' }),
        sub({ id: 'b', name: 'Sooner', anchor_date: '2026-07-18' }),
      ],
      [],
      TODAY,
    );
    expect(got.nearest.name).toBe('Sooner');
    expect(got.nearest.dueDate).toBe('2026-07-18');
  });
});

describe('findNextDue', () => {
  it('finds the soonest upcoming charge beyond the top-up horizon', () => {
    const got = findNextDue([sub({ anchor_date: '2026-09-20' })], TODAY);
    expect(got.dueDate).toBe('2026-09-20');
    expect(got.name).toBe('Netflix');
  });

  it('picks the earliest across subscriptions', () => {
    const got = findNextDue(
      [
        sub({ id: 'a', name: 'Later', anchor_date: '2026-12-01', cycle: 'yearly' }),
        sub({ id: 'b', name: 'Sooner', anchor_date: '2026-08-01', cycle: 'yearly' }),
      ],
      TODAY,
    );
    expect(got.name).toBe('Sooner');
  });

  it('includes a charge due today', () => {
    expect(findNextDue([sub({ anchor_date: TODAY })], TODAY).dueDate).toBe(TODAY);
  });

  it('returns null when nothing is scheduled', () => {
    expect(findNextDue([], TODAY)).toBeNull();
    expect(findNextDue([sub({ status: 'removed', date_removed: '2026-01-01' })], TODAY)).toBeNull();
  });
});
