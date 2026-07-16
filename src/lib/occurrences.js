/**
 * The occurrence engine: given a subscription and a date range, produce every
 * billing occurrence in that range.
 *
 * Pure. Imports only `./dates.js`. No clock, no network, no React — which is why
 * its tests need no mocks.
 *
 * The load-bearing design decision is that occurrence `n` is always computed from
 * the ORIGINAL anchor, never by stepping forward from occurrence `n-1`. That single
 * choice is what makes the short-month rule correct for free: a February clamp
 * cannot leak into March, because March's day is re-derived from the anchor.
 *
 * @typedef {import('./dates.js').ISODate} ISODate
 * @typedef {'weekly'|'monthly'|'quarterly'|'yearly'} Cycle
 *
 * @typedef {object} Occurrence
 * @property {string}  subscriptionId
 * @property {ISODate} dueDate          the calculated billing date; the calendar renders THIS
 * @property {ISODate} earliestDueDate  dueDate minus drift_tolerance_days
 * @property {ISODate} topUpByDate      earliestDueDate minus lead_time_days
 * @property {number}  expectedAmount
 * @property {Cycle}   cycle
 * @property {number}  index            n within the schedule; kept for tests and debugging
 */

import {
  parseISO,
  formatISO,
  addDaysCivil,
  clampedMonthShift,
  daysBetweenCivil,
  compareISO,
  minISO,
  maxISO,
  addDaysISO,
} from './dates.js';

/** Months per step for the calendar-month cycles. `weekly` is handled separately. */
const MONTHS_PER_CYCLE = { monthly: 1, quarterly: 3, yearly: 12 };

export const CYCLES = ['weekly', 'monthly', 'quarterly', 'yearly'];
export const AMBUSH_CYCLES = ['quarterly', 'yearly'];

/**
 * Bound on the index-correction walks. This is an invariant, not a safety net:
 * `estimateIndex` is analytic and should land within one step. If this ever trips,
 * the estimator is wrong and a loud failure beats a slow correct answer.
 */
const MAX_WALK = 8;

/** Bound on a single generate call. A century of weekly billing is ~5200. */
const MAX_OCCURRENCES = 5000;

/** Coerce a possibly-blank sheet value to a non-negative integer. */
function nonNegativeInt(value, fallback = 0) {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return n < 0 ? 0 : Math.trunc(n);
}

/** The n-th occurrence of a schedule, computed from the anchor rather than from n-1. */
function occurrenceAt(anchor, cycle, n) {
  if (cycle === 'weekly') return addDaysCivil(anchor, 7 * n);
  const months = MONTHS_PER_CYCLE[cycle];
  if (months === undefined) throw new RangeError(`unknown cycle: ${JSON.stringify(cycle)}`);
  return clampedMonthShift(anchor, months * n);
}

/**
 * Analytic guess at the index of the first occurrence on or after `target`.
 * Clamping makes it approximate, so callers must correct it with bounded walks.
 */
function estimateIndex(anchor, cycle, target) {
  if (cycle === 'weekly') return Math.floor(daysBetweenCivil(anchor, target) / 7);
  const months = (target.y - anchor.y) * 12 + (target.m - anchor.m);
  return Math.floor(months / MONTHS_PER_CYCLE[cycle]);
}

/**
 * The smallest n >= 0 with occurrenceAt(n) >= lo.
 *
 * Seeks analytically instead of iterating, so a 2020 anchor doesn't cost 78 loops
 * to reach 2026, then corrects the estimate with two bounded walks.
 */
function seekIndex(anchor, cycle, lo) {
  let n = Math.max(0, estimateIndex(anchor, cycle, parseISO(lo)));

  let guard = 0;
  while (n > 0 && compareISO(formatISO(occurrenceAt(anchor, cycle, n - 1)), lo) >= 0) {
    n -= 1;
    if (++guard > MAX_WALK) {
      throw new Error(`seekIndex: back-walk exceeded ${MAX_WALK} steps; estimateIndex is wrong`);
    }
  }

  guard = 0;
  while (compareISO(formatISO(occurrenceAt(anchor, cycle, n)), lo) < 0) {
    n += 1;
    if (++guard > MAX_WALK) {
      throw new Error(`seekIndex: forward-walk exceeded ${MAX_WALK} steps; estimateIndex is wrong`);
    }
  }

  return n;
}

/**
 * The last date this subscription can bill on, or null for open-ended.
 *
 * `status` is deliberately not consulted for scheduling beyond this: an ended
 * subscription is expressed entirely by `date_removed`, which keeps one concept
 * in one place. The bound is INCLUSIVE — a subscription that billed on the day it
 * was removed keeps that occurrence in its history.
 */
function endBound(sub, today) {
  if (sub.date_removed) return sub.date_removed;
  if (sub.status !== 'removed') return null;
  // A removed row with no removal date is malformed. Coerce rather than generate
  // occurrences forever, but require the caller to supply the clock explicitly.
  if (!today) {
    throw new Error(
      `subscription ${sub.id}: status is 'removed' with no date_removed; ` +
        'pass `today` to generateOccurrences to coerce the end bound',
    );
  }
  return today;
}

/**
 * Build the display/scheduling metadata for one occurrence.
 *
 * Drift is one-sided by design: a biller may charge EARLY, so the money must be in
 * place earlier. It never moves `dueDate` — the calendar always renders the
 * calculated date, and only the top-up math looks at the earlier possibility.
 */
function buildOccurrence(sub, dueDate, index) {
  const drift = nonNegativeInt(sub.drift_tolerance_days);
  const lead = nonNegativeInt(sub.lead_time_days);
  const earliestDueDate = addDaysISO(dueDate, -drift);
  return {
    subscriptionId: sub.id,
    dueDate,
    earliestDueDate,
    topUpByDate: addDaysISO(earliestDueDate, -lead),
    expectedAmount: Number(sub.expected_amount),
    cycle: sub.cycle,
    index,
  };
}

/**
 * Every billing occurrence for `sub` within [from, to], inclusive at both ends,
 * sorted ascending.
 *
 * @param {object} sub
 * @param {{from: ISODate, to: ISODate, today?: ISODate}} range
 *   `today` is only consulted for a malformed removed-with-no-date row.
 * @returns {Occurrence[]}
 */
export function generateOccurrences(sub, { from, to, today } = {}) {
  if (!sub || !sub.id) throw new TypeError('generateOccurrences: subscription with an id required');
  if (!CYCLES.includes(sub.cycle)) {
    throw new RangeError(`subscription ${sub.id}: unknown cycle ${JSON.stringify(sub.cycle)}`);
  }
  const anchor = parseISO(sub.anchor_date); // throws on a malformed anchor
  parseISO(from);
  parseISO(to);

  // Never generate before the anchor: the schedule does not exist before it.
  const lo = maxISO(from, sub.anchor_date);
  const end = endBound(sub, today);
  const hi = end ? minISO(to, end) : to;

  if (compareISO(lo, hi) > 0) return [];

  const out = [];
  let n = seekIndex(anchor, sub.cycle, lo);
  let guard = 0;

  for (;;) {
    const dueDate = formatISO(occurrenceAt(anchor, sub.cycle, n));
    if (compareISO(dueDate, hi) > 0) break;
    out.push(buildOccurrence(sub, dueDate, n));
    n += 1;
    if (++guard > MAX_OCCURRENCES) {
      throw new Error(`generateOccurrences: exceeded ${MAX_OCCURRENCES} occurrences for ${sub.id}`);
    }
  }

  return out;
}

/**
 * Occurrences for many subscriptions in one range, sorted by date then name so the
 * calendar renders a stable order within a day.
 */
export function generateAll(subs, range) {
  const byId = new Map(subs.map((s) => [s.id, s]));
  return subs
    .flatMap((sub) => generateOccurrences(sub, range))
    .sort((a, b) => {
      const byDate = compareISO(a.dueDate, b.dueDate);
      if (byDate !== 0) return byDate;
      const an = byId.get(a.subscriptionId)?.name ?? '';
      const bn = byId.get(b.subscriptionId)?.name ?? '';
      return an.localeCompare(bn);
    });
}
