/**
 * Visual tokens, carried over from the Qaza tracker so the two apps feel related.
 *
 * The state colours are the only load-bearing design decision here: `upcoming` and
 * `ambush` must read as clearly different at a glance, since the whole point of the
 * ambush marker is that an infrequent large charge should not blend into the
 * routine monthly ones.
 */

export const COLORS = {
  bg: '#0C0E14',
  surface: '#151824',
  surfaceRaised: '#1D2130',
  text: '#EEEBE4',
  textDim: '#8A90A2',
  border: '#262B3B',
  accent: '#4A7BE8',
};

export const STATE_COLORS = {
  'assumed-paid': '#5A6072', // muted: believed paid, but never confirmed
  'confirmed-paid': '#3FA96B',
  failed: '#D9455F',
  skipped: '#454A5C',
  upcoming: '#4A7BE8',
};

/** Deliberately gold against the upcoming blue — an ambush must not read as routine. */
export const AMBUSH_COLOR = '#E9A435';

export const STATE_LABELS = {
  'assumed-paid': 'Assumed paid',
  'confirmed-paid': 'Paid',
  failed: 'Failed',
  skipped: 'Skipped',
  upcoming: 'Upcoming',
};

export const CYCLE_LABELS = {
  weekly: 'Weekly',
  monthly: 'Monthly',
  quarterly: 'Quarterly',
  yearly: 'Yearly',
};

const MONTHS = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
];

/**
 * Format an ISO date for display without going through `Date`, which would
 * reintroduce the timezone shift the whole engine avoids.
 */
export function formatDate(iso, { withYear = false } = {}) {
  if (!iso) return '';
  const [y, m, d] = iso.split('-').map(Number);
  const month = MONTHS[m - 1]?.slice(0, 3) ?? '';
  return `${d} ${month}${withYear ? ` ${y}` : ''}`;
}

export function formatMonthTitle(year, month) {
  return `${MONTHS[month - 1]} ${year}`;
}

/** Rupees, rounded up: it's a top-up target, and rounding down leaves you short. */
export function formatMoney(amount) {
  const rounded = Math.ceil(Number(amount) || 0);
  return `Rs. ${rounded.toLocaleString('en-PK')}`;
}

export function relativeAge(ms) {
  if (!ms) return 'never';
  const secs = Math.round((Date.now() - ms) / 1000);
  if (secs < 60) return 'just now';
  const mins = Math.round(secs / 60);
  if (mins < 60) return `${mins}m ago`;
  const hours = Math.round(mins / 60);
  if (hours < 24) return `${hours}h ago`;
  return `${Math.round(hours / 24)}d ago`;
}
