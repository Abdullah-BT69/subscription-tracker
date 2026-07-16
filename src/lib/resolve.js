/**
 * Resolution: schedule + payment overrides -> the state the UI paints.
 *
 * The `Payments` tab is sparse. A row exists only when a cycle deviates from the
 * default assumption — in STATUS or in AMOUNT (an amount-only edit is still a
 * `paid` row, which is why a `paid` override is legitimate rather than redundant).
 * Every past billing date without a row is assumed paid at the expected amount.
 *
 * Pure. Imports only sibling `lib/` modules.
 *
 * @typedef {import('./dates.js').ISODate} ISODate
 * @typedef {import('./occurrences.js').Occurrence} Occurrence
 * @typedef {'assumed-paid'|'confirmed-paid'|'failed'|'skipped'|'upcoming'} OccurrenceState
 */

import { compareISO, daysBetweenISO } from './dates.js';
import { generateOccurrences, AMBUSH_CYCLES } from './occurrences.js';

/** Infrequent, large charges get a distinct marker this far out so they don't ambush. */
export const AMBUSH_HORIZON_DAYS = 30;

export const OVERRIDE_STATUSES = ['paid', 'failed', 'skipped'];

const key = (subscriptionId, cycleDate) => `${subscriptionId}|${cycleDate}`;

/** Blank sheet cells arrive as '' rather than null; only a real number counts. */
function optionalAmount(value) {
  if (value === null || value === undefined || value === '') return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

/**
 * Index overrides by (subscription_id, cycle_date).
 *
 * Sheets enforces no uniqueness and `Payments` has no id, so duplicates are
 * possible. Resolution is last-row-wins, and the duplicate count is reported so a
 * caller can surface it rather than let it rot silently.
 *
 * @returns {{index: Map<string, object>, duplicates: number}}
 */
export function buildPaymentIndex(payments = []) {
  const index = new Map();
  let duplicates = 0;
  for (const p of payments) {
    const k = key(p.subscription_id, p.cycle_date);
    if (index.has(k)) duplicates += 1;
    index.set(k, p); // last wins
  }
  return { index, duplicates };
}

/**
 * The display state of one occurrence.
 *
 * Note the past test is strict: an occurrence due TODAY is `upcoming`, not
 * assumed-paid. The spec's default-paid rule says "any PAST billing date", and
 * today's charge may not have landed yet — claiming it as paid would be a guess
 * about money.
 *
 * @param {Occurrence} occ
 * @param {object} sub
 * @param {Map<string, object>} index from buildPaymentIndex
 * @param {ISODate} today
 */
export function resolveOccurrence(occ, sub, index, today) {
  const override = index.get(key(occ.subscriptionId, occ.dueDate));
  const isPast = compareISO(occ.dueDate, today) < 0;

  let state;
  if (override) {
    if (!OVERRIDE_STATUSES.includes(override.status)) {
      throw new RangeError(
        `payment override ${key(occ.subscriptionId, occ.dueDate)}: ` +
          `unknown status ${JSON.stringify(override.status)}`,
      );
    }
    state = override.status === 'paid' ? 'confirmed-paid' : override.status;
  } else {
    state = isPast ? 'assumed-paid' : 'upcoming';
  }

  const actual = override ? optionalAmount(override.actual_amount) : null;

  // The nominal amount attached to this cycle. Callers decide what to count:
  // summary.js excludes skipped cycles rather than zeroing them here, so the
  // detail view can still show what a skipped cycle would have cost.
  const amount = actual ?? occ.expectedAmount;

  const daysAway = daysBetweenISO(today, occ.dueDate);
  const isAmbush =
    state === 'upcoming' &&
    AMBUSH_CYCLES.includes(occ.cycle) &&
    daysAway >= 0 &&
    daysAway <= AMBUSH_HORIZON_DAYS;

  return {
    ...occ,
    name: sub?.name ?? '',
    state,
    amount,
    isActualAmount: actual !== null,
    isAmbush,
    daysAway,
    note: override?.note || '',
  };
}

/**
 * Resolve a whole range for many subscriptions — the calendar's data source.
 *
 * @param {object[]} subs
 * @param {object[]} payments
 * @param {{from: ISODate, to: ISODate, today: ISODate}} range
 */
export function resolveRange(subs, payments, { from, to, today }) {
  const { index } = buildPaymentIndex(payments);
  const byId = new Map(subs.map((s) => [s.id, s]));

  return subs
    .flatMap((sub) => generateOccurrences(sub, { from, to, today }))
    .map((occ) => resolveOccurrence(occ, byId.get(occ.subscriptionId), index, today))
    .sort((a, b) => compareISO(a.dueDate, b.dueDate) || a.name.localeCompare(b.name));
}

/** Group resolved occurrences by due date, for a month grid. */
export function groupByDate(resolved) {
  const byDate = new Map();
  for (const occ of resolved) {
    if (!byDate.has(occ.dueDate)) byDate.set(occ.dueDate, []);
    byDate.get(occ.dueDate).push(occ);
  }
  return byDate;
}

/**
 * Overrides that match no generated occurrence in the range.
 *
 * These are invisible in the UI by construction — they key on a `cycle_date` that
 * the engine no longer produces (an edited `cycle` or `anchor_date` will do it).
 * Silent data loss is the worst kind, so they get reported rather than dropped.
 *
 * @param {{from: ISODate, to: ISODate, today: ISODate}} range
 * @returns {object[]} the orphaned payment rows
 */
export function findOrphanOverrides(subs, payments = [], { from, to, today }) {
  const known = new Set();
  const subIds = new Set(subs.map((s) => s.id));
  for (const sub of subs) {
    for (const occ of generateOccurrences(sub, { from, to, today })) {
      known.add(key(sub.id, occ.dueDate));
    }
  }

  return payments.filter((p) => {
    // Only judge rows whose date falls inside the range we actually generated;
    // an override outside the window isn't orphaned, just out of view.
    const inRange = compareISO(p.cycle_date, from) >= 0 && compareISO(p.cycle_date, to) <= 0;
    if (!inRange) return false;
    if (!subIds.has(p.subscription_id)) return true; // override for a nonexistent subscription
    return !known.has(key(p.subscription_id, p.cycle_date));
  });
}
