/**
 * The home summary: "Top up Rs. X by [date]".
 *
 * Two things here are easy to get subtly wrong, and both are pinned by tests:
 *
 *  - The buffer is a PERCENT. The original spec said `expected_amount * (1 + buffer_pct)`,
 *    which with the default `buffer_pct = 5` multiplies by SIX. It must be /100.
 *  - The top-up deadline is the minimum `topUpByDate` across every occurrence in the
 *    horizon — NOT the nearest occurrence's. A subscription due later with a longer
 *    lead time can need the money sooner.
 *
 * Pure. Imports only sibling `lib/` modules.
 *
 * @typedef {import('./dates.js').ISODate} ISODate
 */

import { compareISO, daysBetweenISO, addDaysISO, maxISO } from './dates.js';
import { generateOccurrences } from './occurrences.js';
import { buildPaymentIndex, resolveOccurrence } from './resolve.js';

export const DEFAULT_HORIZON_DAYS = 7;
export const SUPPORTED_CURRENCY = 'PKR';

/** Apply the percentage buffer. The /100 is the whole point of this function. */
export function withBuffer(amount, bufferPct) {
  const pct = Number(bufferPct);
  const safePct = Number.isFinite(pct) && pct > 0 ? pct : 0;
  return Number(amount) * (1 + safePct / 100);
}

/**
 * Total to have on hand for the next `horizonDays`, and the date to have it by.
 *
 * Horizon membership uses `earliestDueDate`, not `dueDate`: a subscription whose
 * biller may charge early is effectively due early, and that's the whole reason
 * drift is modelled.
 *
 * @param {object[]} subs
 * @param {object[]} payments
 * @param {ISODate} today
 * @param {number} horizonDays
 * @returns {{total: number, topUpByDate: ISODate|null, overdue: boolean,
 *            nearest: object|null, included: object[]}}
 */
export function computeTopUp(subs = [], payments = [], today, horizonDays = DEFAULT_HORIZON_DAYS) {
  if (!today) throw new TypeError('computeTopUp: `today` is required');

  // A single foreign-currency row would silently corrupt the total, and a wrong
  // number here is the exact failure this app exists to prevent. Refuse instead.
  const foreign = subs.find(
    (s) => s.status !== 'removed' && s.currency && s.currency !== SUPPORTED_CURRENCY,
  );
  if (foreign) {
    throw new RangeError(
      `subscription ${foreign.id} is in ${foreign.currency}; only ${SUPPORTED_CURRENCY} is supported. ` +
        'Refusing to sum mixed currencies.',
    );
  }

  const horizonEnd = addDaysISO(today, horizonDays);
  const { index } = buildPaymentIndex(payments);

  // Generate a little wider than the horizon: drift pulls an occurrence's
  // effective date EARLIER, so a charge dated past the horizon can still fall
  // inside it. Widen by the largest drift present rather than guessing.
  const maxDrift = subs.reduce((m, s) => Math.max(m, Number(s.drift_tolerance_days) || 0), 0);
  const generateTo = addDaysISO(horizonEnd, maxDrift);

  const included = [];
  for (const sub of subs) {
    const occurrences = generateOccurrences(sub, { from: today, to: generateTo, today });
    for (const occ of occurrences) {
      // Membership is on the earliest the biller might take the money.
      if (compareISO(occ.earliestDueDate, horizonEnd) > 0) continue;
      if (compareISO(occ.earliestDueDate, today) < 0 && compareISO(occ.dueDate, today) < 0) continue;

      const resolved = resolveOccurrence(occ, sub, index, today);
      // A cycle already settled or deliberately skipped needs no money.
      if (resolved.state === 'skipped' || resolved.state === 'confirmed-paid') continue;

      included.push({
        ...resolved,
        // A known actual amount is a fact; padding a fact with a safety buffer
        // would overstate the top-up. Only estimates get the buffer.
        requiredAmount: resolved.isActualAmount
          ? resolved.amount
          : withBuffer(resolved.amount, sub.buffer_pct),
      });
    }
  }

  included.sort((a, b) => compareISO(a.dueDate, b.dueDate) || a.name.localeCompare(b.name));

  const total = included.reduce((sum, o) => sum + o.requiredAmount, 0);

  let topUpByDate = null;
  for (const occ of included) {
    topUpByDate = topUpByDate === null ? occ.topUpByDate : minOf(topUpByDate, occ.topUpByDate);
  }

  // A deadline in the past means the money was needed already; say so rather than
  // render a date that has been and gone.
  const overdue = topUpByDate !== null && compareISO(topUpByDate, today) < 0;
  if (overdue) topUpByDate = maxISO(topUpByDate, today);

  return {
    total,
    topUpByDate,
    overdue,
    nearest: included[0] ?? null,
    included,
  };
}

const minOf = (a, b) => (compareISO(a, b) <= 0 ? a : b);

/**
 * The next occurrence due on or after `today`, across all subscriptions.
 * Unbounded by the top-up horizon — the home view still wants to name what's next
 * even when nothing is due this week.
 */
export function findNextDue(subs = [], today, lookaheadDays = 400) {
  const to = addDaysISO(today, lookaheadDays);
  let best = null;
  for (const sub of subs) {
    for (const occ of generateOccurrences(sub, { from: today, to, today })) {
      if (daysBetweenISO(today, occ.dueDate) < 0) continue;
      if (!best || compareISO(occ.dueDate, best.dueDate) < 0) {
        best = { ...occ, name: sub.name };
      }
      break; // occurrences are sorted; the first in range is this sub's soonest
    }
  }
  return best;
}
