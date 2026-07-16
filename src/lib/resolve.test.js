import { describe, it, expect } from 'vitest';
import {
  buildPaymentIndex,
  resolveOccurrence,
  resolveRange,
  groupByDate,
  findOrphanOverrides,
} from './resolve.js';
import { generateOccurrences } from './occurrences.js';

const TODAY = '2026-07-17';

function sub(overrides = {}) {
  return {
    id: 'sub-1',
    name: 'Netflix',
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

function pay(overrides = {}) {
  return {
    subscription_id: 'sub-1',
    cycle_date: '2026-03-15',
    status: 'paid',
    actual_amount: null,
    note: '',
    ...overrides,
  };
}

/** Resolve a single occurrence of `s` on `date`. */
function resolveOn(s, date, payments = [], today = TODAY) {
  const [occ] = generateOccurrences(s, { from: date, to: date, today });
  const { index } = buildPaymentIndex(payments);
  return resolveOccurrence(occ, s, index, today);
}

describe('buildPaymentIndex', () => {
  it('keys on subscription and cycle date', () => {
    const { index } = buildPaymentIndex([pay({ note: 'hi' })]);
    expect(index.get('sub-1|2026-03-15').note).toBe('hi');
    expect(index.get('sub-1|2026-04-15')).toBeUndefined();
  });

  it('resolves duplicates last-wins and counts them', () => {
    const { index, duplicates } = buildPaymentIndex([
      pay({ note: 'first' }),
      pay({ note: 'second' }),
    ]);
    expect(index.get('sub-1|2026-03-15').note).toBe('second');
    expect(duplicates).toBe(1);
  });

  it('reports no duplicates for distinct keys', () => {
    const { duplicates } = buildPaymentIndex([pay(), pay({ cycle_date: '2026-04-15' })]);
    expect(duplicates).toBe(0);
  });

  it('handles an empty list', () => {
    expect(buildPaymentIndex().index.size).toBe(0);
  });
});

describe('default-paid logic', () => {
  it('treats a past date with no override as assumed-paid at the expected amount', () => {
    const got = resolveOn(sub(), '2026-03-15');
    expect(got.state).toBe('assumed-paid');
    expect(got.amount).toBe(1000);
    expect(got.isActualAmount).toBe(false);
  });

  it('treats a future date with no override as upcoming', () => {
    const got = resolveOn(sub(), '2026-08-15');
    expect(got.state).toBe('upcoming');
  });

  it("treats TODAY's occurrence as upcoming, not assumed-paid", () => {
    // The spec says "any PAST billing date" — today's charge may not have landed
    // yet, so claiming it as paid would be a guess about money.
    const got = resolveOn(sub({ anchor_date: '2026-07-17' }), TODAY);
    expect(got.state).toBe('upcoming');
  });

  it('treats yesterday as past', () => {
    const got = resolveOn(sub({ anchor_date: '2026-07-16' }), '2026-07-16');
    expect(got.state).toBe('assumed-paid');
  });
});

describe('overrides', () => {
  it('marks an explicit paid override as confirmed-paid', () => {
    const got = resolveOn(sub(), '2026-03-15', [pay({ status: 'paid' })]);
    expect(got.state).toBe('confirmed-paid');
    expect(got.amount).toBe(1000);
  });

  it('uses actual_amount when it differs from expected', () => {
    const got = resolveOn(sub(), '2026-03-15', [pay({ status: 'paid', actual_amount: 1200 })]);
    expect(got.state).toBe('confirmed-paid');
    expect(got.amount).toBe(1200);
    expect(got.isActualAmount).toBe(true);
  });

  it('marks failed and skipped overrides', () => {
    expect(resolveOn(sub(), '2026-03-15', [pay({ status: 'failed' })]).state).toBe('failed');
    expect(resolveOn(sub(), '2026-08-15', [pay({ cycle_date: '2026-08-15', status: 'skipped' })]).state).toBe(
      'skipped',
    );
  });

  it('lets an override win over the past/future default', () => {
    // A failed override on a past date must not read as assumed-paid.
    expect(resolveOn(sub(), '2026-03-15', [pay({ status: 'failed' })]).state).not.toBe('assumed-paid');
  });

  it('treats a blank actual_amount from the sheet as absent', () => {
    const got = resolveOn(sub(), '2026-03-15', [pay({ status: 'paid', actual_amount: '' })]);
    expect(got.amount).toBe(1000);
    expect(got.isActualAmount).toBe(false);
  });

  it('carries the note through', () => {
    const got = resolveOn(sub(), '2026-03-15', [pay({ note: 'price hike' })]);
    expect(got.note).toBe('price hike');
  });

  it('throws on an unknown override status rather than rendering it as upcoming', () => {
    expect(() => resolveOn(sub(), '2026-03-15', [pay({ status: 'pending' })])).toThrow(RangeError);
  });
});

describe('ambush highlighting', () => {
  it('flags a quarterly charge inside the 30-day horizon', () => {
    // due today+29
    const got = resolveOn(sub({ cycle: 'quarterly', anchor_date: '2026-08-15' }), '2026-08-15');
    expect(got.daysAway).toBe(29);
    expect(got.isAmbush).toBe(true);
  });

  it('flags a yearly charge inside the horizon', () => {
    const got = resolveOn(sub({ cycle: 'yearly', anchor_date: '2026-08-01' }), '2026-08-01');
    expect(got.isAmbush).toBe(true);
  });

  it('does not flag a quarterly charge beyond the horizon', () => {
    // due today+31
    const got = resolveOn(sub({ cycle: 'quarterly', anchor_date: '2026-08-17' }), '2026-08-17');
    expect(got.daysAway).toBe(31);
    expect(got.isAmbush).toBe(false);
  });

  it('does not flag routine monthly charges — that is the entire point', () => {
    const got = resolveOn(sub({ cycle: 'monthly', anchor_date: '2026-07-22' }), '2026-07-22');
    expect(got.daysAway).toBe(5);
    expect(got.isAmbush).toBe(false);
  });

  it('does not flag an already-settled quarterly charge', () => {
    const s = sub({ cycle: 'quarterly', anchor_date: '2026-08-15' });
    const got = resolveOn(s, '2026-08-15', [pay({ cycle_date: '2026-08-15', status: 'paid' })]);
    expect(got.state).toBe('confirmed-paid');
    expect(got.isAmbush).toBe(false);
  });

  it('does not flag a past quarterly charge', () => {
    const got = resolveOn(sub({ cycle: 'quarterly', anchor_date: '2026-04-15' }), '2026-04-15');
    expect(got.isAmbush).toBe(false);
  });

  it('flags a quarterly charge due today', () => {
    const got = resolveOn(sub({ cycle: 'quarterly', anchor_date: TODAY }), TODAY);
    expect(got.daysAway).toBe(0);
    expect(got.isAmbush).toBe(true);
  });
});

describe('resolveRange', () => {
  it('resolves and sorts occurrences across subscriptions', () => {
    const netflix = sub({ id: 'a', name: 'Netflix', anchor_date: '2026-07-20' });
    const gym = sub({ id: 'b', name: 'Gym', anchor_date: '2026-07-05' });
    const got = resolveRange([netflix, gym], [], {
      from: '2026-07-01',
      to: '2026-07-31',
      today: TODAY,
    });
    expect(got.map((o) => [o.dueDate, o.name, o.state])).toEqual([
      ['2026-07-05', 'Gym', 'assumed-paid'],
      ['2026-07-20', 'Netflix', 'upcoming'],
    ]);
  });

  it('applies each override to the right subscription', () => {
    const a = sub({ id: 'a', name: 'A', anchor_date: '2026-07-05' });
    const b = sub({ id: 'b', name: 'B', anchor_date: '2026-07-05' });
    const got = resolveRange([a, b], [{ subscription_id: 'b', cycle_date: '2026-07-05', status: 'failed' }], {
      from: '2026-07-01',
      to: '2026-07-31',
      today: TODAY,
    });
    expect(got.find((o) => o.subscriptionId === 'a').state).toBe('assumed-paid');
    expect(got.find((o) => o.subscriptionId === 'b').state).toBe('failed');
  });
});

describe('groupByDate', () => {
  it('groups multiple charges landing on one day', () => {
    const a = sub({ id: 'a', name: 'A', anchor_date: '2026-07-05' });
    const b = sub({ id: 'b', name: 'B', anchor_date: '2026-07-05' });
    const grouped = groupByDate(
      resolveRange([a, b], [], { from: '2026-07-01', to: '2026-07-31', today: TODAY }),
    );
    expect(grouped.get('2026-07-05')).toHaveLength(2);
    expect(grouped.has('2026-07-06')).toBe(false);
  });
});

describe('findOrphanOverrides', () => {
  const range = { from: '2026-01-01', to: '2026-12-31', today: TODAY };

  it('reports an override whose cycle_date matches no occurrence', () => {
    // Anchored on the 15th, so a row dated the 22nd can never be rendered.
    const orphans = findOrphanOverrides([sub()], [pay({ cycle_date: '2026-03-22' })], range);
    expect(orphans).toHaveLength(1);
    expect(orphans[0].cycle_date).toBe('2026-03-22');
  });

  it('reports an override pointing at a subscription that no longer exists', () => {
    const orphans = findOrphanOverrides([sub()], [pay({ subscription_id: 'ghost' })], range);
    expect(orphans).toHaveLength(1);
  });

  it('does not report a matching override', () => {
    expect(findOrphanOverrides([sub()], [pay({ cycle_date: '2026-03-15' })], range)).toEqual([]);
  });

  it('does not report an override that is merely outside the range', () => {
    const orphans = findOrphanOverrides([sub()], [pay({ cycle_date: '2025-03-15' })], range);
    expect(orphans).toEqual([]);
  });

  it('reports an override stranded past a removal date', () => {
    const s = sub({ status: 'removed', date_removed: '2026-02-28' });
    const orphans = findOrphanOverrides([s], [pay({ cycle_date: '2026-05-15' })], range);
    expect(orphans).toHaveLength(1);
  });
});
