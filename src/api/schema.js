/**
 * Normalize rows coming off Google Sheets.
 *
 * Sheets is not a typed store. Blank cells arrive as '' rather than null, numbers
 * can arrive as strings, and a date column that was never formatted as plain text
 * arrives as an ISO timestamp. The engine's contract is stricter than that, so
 * everything is coerced once here rather than defensively everywhere downstream.
 */

const ISO_RE = /^\d{4}-\d{2}-\d{2}$/;

/** Blank-ish sheet values, in one place. */
const isBlank = (v) => v === null || v === undefined || v === '';

function toNumber(v, fallback) {
  if (isBlank(v)) return fallback;
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
}

/**
 * Coerce a cell to 'YYYY-MM-DD'.
 *
 * The server already formats date columns as text, but a column formatted as a date
 * by hand comes back as '2026-07-30T19:00:00.000Z' — which is the previous civil day
 * in Karachi. Truncating the UTC timestamp would bake that off-by-one in, so this
 * refuses rather than guesses: a wrong billing date is the failure this app exists
 * to prevent.
 */
function toISODate(v, field) {
  if (isBlank(v)) return null;
  const s = String(v);
  if (ISO_RE.test(s)) return s;
  throw new TypeError(
    `${field} is not a plain YYYY-MM-DD date (got ${JSON.stringify(s)}). ` +
      'Format that column as plain text in the sheet and re-run setupSheet.',
  );
}

function toText(v) {
  return isBlank(v) ? '' : String(v);
}

/** @returns a subscription the occurrence engine will accept. */
export function normalizeSubscription(row) {
  return {
    id: toText(row.id),
    name: toText(row.name),
    expected_amount: toNumber(row.expected_amount, 0),
    currency: toText(row.currency) || 'PKR',
    cycle: toText(row.cycle),
    anchor_date: toISODate(row.anchor_date, `subscription ${row.id} anchor_date`),
    lead_time_days: toNumber(row.lead_time_days, 0),
    buffer_pct: toNumber(row.buffer_pct, 5),
    drift_tolerance_days: toNumber(row.drift_tolerance_days, 0),
    status: toText(row.status) || 'active',
    date_added: toISODate(row.date_added, `subscription ${row.id} date_added`),
    date_removed: toISODate(row.date_removed, `subscription ${row.id} date_removed`),
  };
}

export function normalizePayment(row) {
  return {
    subscription_id: toText(row.subscription_id),
    cycle_date: toISODate(row.cycle_date, `payment ${row.subscription_id} cycle_date`),
    status: toText(row.status),
    // Deliberately null rather than 0: an absent actual means "use the expected
    // amount", whereas 0 would mean a genuinely free cycle.
    actual_amount: isBlank(row.actual_amount) ? null : toNumber(row.actual_amount, null),
    note: toText(row.note),
    updated_at: toText(row.updated_at),
  };
}

/**
 * Normalize a whole getAll payload, dropping rows too malformed to use rather than
 * letting one bad row blank the entire app. Problems are returned, not swallowed.
 *
 * @returns {{subscriptions: object[], payments: object[], problems: string[]}}
 */
export function normalizeAll(data) {
  const problems = [];

  const subscriptions = [];
  for (const row of data.subscriptions ?? []) {
    try {
      const sub = normalizeSubscription(row);
      if (!sub.id) throw new TypeError('row has no id');
      subscriptions.push(sub);
    } catch (err) {
      problems.push(`Subscription row skipped: ${err.message}`);
    }
  }

  const payments = [];
  for (const row of data.payments ?? []) {
    try {
      payments.push(normalizePayment(row));
    } catch (err) {
      problems.push(`Payment row skipped: ${err.message}`);
    }
  }

  if (data.duplicatePayments > 0) {
    problems.push(
      `${data.duplicatePayments} duplicate payment row(s) in the sheet; the last of each is being used.`,
    );
  }

  return { subscriptions, payments, problems };
}

/** The visible subscriptions: removed ones stay in history but not in the list. */
export const activeSubscriptions = (subs) => subs.filter((s) => s.status !== 'removed');
