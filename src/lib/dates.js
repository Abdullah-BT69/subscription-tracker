/**
 * Civil-date arithmetic with no dependency on `Date`.
 *
 * `new Date('2026-07-03')` parses as UTC midnight and renders as the previous day
 * anywhere west of Greenwich. `new Date(2026, 6, 3)` is local midnight, which does
 * not exist in some zones on DST transition days. Both are avoided entirely: dates
 * are `{y, m, d}` civil tuples and every operation is integer math.
 *
 * `todayISO` is the only function in the codebase that reads the clock. Its result
 * is passed as a parameter into everything downstream, which keeps the rest pure.
 *
 * @typedef {{y: number, m: number, d: number}} Civil  m is 1-12, d is 1-31
 * @typedef {string} ISODate  'YYYY-MM-DD', always a LOCAL civil date
 */

const ISO_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

export function isLeap(y) {
  return (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;
}

const MONTH_LENGTHS = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];

export function daysInMonth(y, m) {
  if (m < 1 || m > 12) throw new RangeError(`month out of range: ${m}`);
  return m === 2 && isLeap(y) ? 29 : MONTH_LENGTHS[m - 1];
}

/** @param {ISODate} s @returns {Civil} */
export function parseISO(s) {
  if (typeof s !== 'string') throw new TypeError(`expected ISO date string, got ${typeof s}`);
  const match = ISO_RE.exec(s);
  if (!match) throw new RangeError(`malformed ISO date: ${JSON.stringify(s)}`);
  const y = Number(match[1]);
  const m = Number(match[2]);
  const d = Number(match[3]);
  if (m < 1 || m > 12) throw new RangeError(`month out of range in ${s}`);
  if (d < 1 || d > daysInMonth(y, m)) throw new RangeError(`day out of range in ${s}`);
  return { y, m, d };
}

/** @param {Civil} c @returns {ISODate} */
export function formatISO({ y, m, d }) {
  return `${String(y).padStart(4, '0')}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

/**
 * Days since 1970-01-01 (Howard Hinnant's days_from_civil). Proleptic Gregorian,
 * exact for any year, no floating point beyond integer division.
 */
function daysFromCivil({ y, m, d }) {
  const yy = y - (m <= 2 ? 1 : 0);
  const era = Math.floor((yy >= 0 ? yy : yy - 399) / 400);
  const yoe = yy - era * 400;
  const doy = Math.floor((153 * (m + (m > 2 ? -3 : 9)) + 2) / 5) + d - 1;
  const doe = yoe * 365 + Math.floor(yoe / 4) - Math.floor(yoe / 100) + doy;
  return era * 146097 + doe - 719468;
}

/** Inverse of daysFromCivil. @returns {Civil} */
function civilFromDays(z) {
  const zz = z + 719468;
  const era = Math.floor((zz >= 0 ? zz : zz - 146096) / 146097);
  const doe = zz - era * 146097;
  const yoe = Math.floor(
    (doe - Math.floor(doe / 1460) + Math.floor(doe / 36524) - Math.floor(doe / 146096)) / 365,
  );
  const y = yoe + era * 400;
  const doy = doe - (365 * yoe + Math.floor(yoe / 4) - Math.floor(yoe / 100));
  const mp = Math.floor((5 * doy + 2) / 153);
  const d = doy - Math.floor((153 * mp + 2) / 5) + 1;
  const m = mp + (mp < 10 ? 3 : -9);
  return { y: y + (m <= 2 ? 1 : 0), m, d };
}

/** @param {Civil} c @param {number} n @returns {Civil} */
export function addDaysCivil(c, n) {
  return civilFromDays(daysFromCivil(c) + n);
}

/** Signed day count from `a` to `b`. @returns {number} */
export function daysBetweenCivil(a, b) {
  return daysFromCivil(b) - daysFromCivil(a);
}

/**
 * Day of week with Monday = 0, for laying out a calendar grid.
 *
 * Derived from the day count rather than `new Date(iso).getDay()` (a UTC parse that
 * would shift the whole grid by a column in some timezones) and rather than a second
 * algorithm like Zeller's, which could disagree with the arithmetic above. The epoch,
 * 1970-01-01, was a Thursday — index 3 in a Monday-first week.
 *
 * @param {ISODate} iso
 * @returns {number} 0 = Monday … 6 = Sunday
 */
export function mondayIndex(iso) {
  const days = daysFromCivil(parseISO(iso));
  return (((days + 3) % 7) + 7) % 7;
}

/**
 * Shift by whole months, clamping the day to the target month's length.
 *
 * The day is always taken from the ORIGINAL anchor, never from a previously
 * clamped result — this is what stops Jan 31 -> Feb 28 from dragging March to
 * the 28th. Callers must pass the original anchor and an absolute month offset.
 *
 * @param {Civil} c @param {number} months may be negative
 * @returns {Civil}
 */
export function clampedMonthShift({ y, m, d }, months) {
  const total = y * 12 + (m - 1) + months;
  const ny = Math.floor(total / 12);
  const nm = ((total % 12) + 12) % 12 + 1; // floor-mod: total can be negative
  return { y: ny, m: nm, d: Math.min(d, daysInMonth(ny, nm)) };
}

/**
 * Chronological comparison of two ISO dates. Plain string comparison is correct
 * here precisely because formatISO zero-pads every field.
 * @returns {number} <0 if a before b, 0 if equal, >0 if a after b
 */
export function compareISO(a, b) {
  return a < b ? -1 : a > b ? 1 : 0;
}

export const minISO = (a, b) => (compareISO(a, b) <= 0 ? a : b);
export const maxISO = (a, b) => (compareISO(a, b) >= 0 ? a : b);

/** Convenience wrappers so callers never destructure civil tuples themselves. */
export function addDaysISO(iso, n) {
  return formatISO(addDaysCivil(parseISO(iso), n));
}

export function daysBetweenISO(a, b) {
  return daysBetweenCivil(parseISO(a), parseISO(b));
}

/**
 * The ONLY clock/timezone read in the codebase.
 *
 * Uses the local-time getters, never `toISOString().slice(0, 10)` — the latter is
 * UTC and reports the wrong day for half of every day in a UTC+5 zone.
 *
 * @param {Date} now inject a fixed Date to test
 * @returns {ISODate}
 */
export function todayISO(now = new Date()) {
  return formatISO({ y: now.getFullYear(), m: now.getMonth() + 1, d: now.getDate() });
}
