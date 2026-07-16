/**
 * Subscription Tracker — Google Apps Script backend.
 *
 * Paste this into the Apps Script editor bound to the tracker spreadsheet.
 * See README.md in this folder for the deployment runbook.
 *
 * Two constraints shape this whole file:
 *
 *  1. CORS. Apps Script cannot answer an OPTIONS preflight — there is no doOptions.
 *     So the client must send only "simple" requests: no custom headers (which rules
 *     out Authorization, hence the token in the body) and a Content-Type of
 *     text/plain. The body is still JSON; only the declared type is a lie.
 *
 *  2. ContentService cannot set an HTTP status code. Every response is 200, so
 *     success is carried by the `ok` field rather than the status line.
 */

var SHEET_SUBSCRIPTIONS = 'Subscriptions';
var SHEET_PAYMENTS = 'Payments';
var VERSION = '1.0.0';
var LOCK_TIMEOUT_MS = 20000;

var SUBSCRIPTION_HEADERS = [
  'id', 'name', 'expected_amount', 'currency', 'cycle', 'anchor_date',
  'lead_time_days', 'buffer_pct', 'drift_tolerance_days', 'status',
  'date_added', 'date_removed',
];

var PAYMENT_HEADERS = [
  'subscription_id', 'cycle_date', 'status', 'actual_amount', 'note', 'updated_at',
];

/** Columns holding civil dates; these must never become Date objects on the wire. */
var DATE_COLUMNS = {
  anchor_date: true, date_added: true, date_removed: true, cycle_date: true,
};

var CYCLES = ['weekly', 'monthly', 'quarterly', 'yearly'];
var MONTHS_PER_CYCLE = { monthly: 1, quarterly: 3, yearly: 12 };

// ---------------------------------------------------------------------------
// One-time setup
// ---------------------------------------------------------------------------

/**
 * Create both tabs with the right headers and formatting. Run this ONCE from the
 * Apps Script editor (select setupSheet, press Run) before deploying.
 *
 * The formatting is the point, and it must happen BEFORE any data is entered:
 *
 *  - Date columns as plain text, so a cell never becomes a Date object that
 *    JSON.stringify would emit as UTC and shift by a day.
 *  - buffer_pct as plain number. A percent-formatted cell returns 0.05 rather
 *    than 5, which would silently divide the buffer by a hundred.
 *
 * Safe to re-run: it only adds what is missing.
 */
function setupSheet() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();

  var specs = [
    { name: SHEET_SUBSCRIPTIONS, headers: SUBSCRIPTION_HEADERS },
    { name: SHEET_PAYMENTS, headers: PAYMENT_HEADERS },
  ];

  specs.forEach(function (spec) {
    var s = ss.getSheetByName(spec.name) || ss.insertSheet(spec.name);
    if (s.getLastRow() === 0) {
      s.getRange(1, 1, 1, spec.headers.length).setValues([spec.headers]).setFontWeight('bold');
      s.setFrozenRows(1);
    }
    // Text format for date columns; plain number for everything else.
    spec.headers.forEach(function (h, i) {
      var col = s.getRange(2, i + 1, Math.max(s.getMaxRows() - 1, 1), 1);
      if (DATE_COLUMNS[h] || h === 'id' || h === 'subscription_id' || h === 'updated_at') {
        col.setNumberFormat('@'); // plain text
      } else if (h === 'buffer_pct' || h === 'expected_amount' || h === 'actual_amount' ||
                 h === 'lead_time_days' || h === 'drift_tolerance_days') {
        col.setNumberFormat('0.####'); // never a percent format
      }
    });
    s.autoResizeColumns(1, spec.headers.length);
  });

  var props = PropertiesService.getScriptProperties();
  var hasToken = !!props.getProperty('API_TOKEN');
  var message = 'Tabs ready. ' + (hasToken
    ? 'API_TOKEN is set.'
    : 'NEXT: set an API_TOKEN script property (Project Settings > Script Properties).');
  console.log(message);
  return message;
}

/** Generate a token to paste into the API_TOKEN script property. */
function generateToken() {
  var token = Utilities.getUuid() + Utilities.getUuid().replace(/-/g, '');
  console.log('Copy this into Project Settings > Script Properties > API_TOKEN:\n' + token);
  return token;
}

// ---------------------------------------------------------------------------
// Entry points
// ---------------------------------------------------------------------------

/**
 * Unauthenticated health check. Useful for confirming from a browser address bar
 * that /exec is live and serving the version you think it is — the single most
 * common deployment mistake is editing the code and forgetting to redeploy.
 */
function doGet() {
  return json({ ok: true, version: VERSION, serverTime: nowISO() });
}

function doPost(e) {
  try {
    if (!e || !e.postData || !e.postData.contents) {
      return json(fail('VALIDATION', 'Empty request body'));
    }

    var req;
    try {
      req = JSON.parse(e.postData.contents);
    } catch (parseErr) {
      return json(fail('VALIDATION', 'Body is not valid JSON'));
    }

    if (!checkToken(req.token)) return json(fail('UNAUTHORIZED', 'Bad or missing token'));

    var handler = HANDLERS[req.action];
    if (!handler) return json(fail('VALIDATION', 'Unknown action: ' + req.action));

    var payload = req.payload || {};
    // Reads skip the lock: single user, and it would cost latency on the hot path.
    var data = req.action === 'getAll' ? handler(payload) : withLock(function () { return handler(payload); });

    return json({ ok: true, data: data, serverTime: nowISO() });
  } catch (err) {
    if (err && err.appCode) return json(fail(err.appCode, err.message));
    // Log the stack server-side; return only the message.
    console.error(err && err.stack ? err.stack : err);
    return json(fail('INTERNAL', String((err && err.message) || err)));
  }
}

var HANDLERS = {
  getAll: handleGetAll,
  upsertSubscription: handleUpsertSubscription,
  updateSubscription: handleUpdateSubscription,
  removeSubscription: handleRemoveSubscription,
  setPaymentOverride: handleSetPaymentOverride,
  clearPaymentOverride: handleClearPaymentOverride,
};

// ---------------------------------------------------------------------------
// Plumbing
// ---------------------------------------------------------------------------

function json(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(
    ContentService.MimeType.JSON
  );
}

function fail(code, message) {
  return { ok: false, error: { code: code, message: message } };
}

/** Throw an error that doPost will surface with a specific code. */
function abort(code, message) {
  var err = new Error(message);
  err.appCode = code;
  throw err;
}

function checkToken(token) {
  var expected = PropertiesService.getScriptProperties().getProperty('API_TOKEN');
  if (!expected) abort('INTERNAL', 'API_TOKEN script property is not set');
  return typeof token === 'string' && token === expected;
}

/**
 * Serialize writes. Read-modify-write on a Sheet is not atomic, and every write
 * here scans for an existing row before deciding to insert or update.
 */
function withLock(fn) {
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(LOCK_TIMEOUT_MS)) abort('BUSY', 'Another write is in progress');
  try {
    var result = fn();
    // Flush BEFORE releasing. Apps Script batches Sheets calls, so releasing the
    // lock first would reopen the race this lock just closed.
    SpreadsheetApp.flush();
    return result;
  } finally {
    lock.releaseLock();
  }
}

function tz() {
  return Session.getScriptTimeZone();
}

function nowISO() {
  return Utilities.formatDate(new Date(), tz(), "yyyy-MM-dd'T'HH:mm:ssXXX");
}

function todayISO() {
  return Utilities.formatDate(new Date(), tz(), 'yyyy-MM-dd');
}

function sheet(name) {
  var s = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(name);
  if (!s) abort('INTERNAL', 'Missing sheet tab: ' + name);
  return s;
}

/**
 * Normalize a cell for JSON.
 *
 * A date-formatted cell comes back as a Date, and JSON.stringify would emit UTC —
 * shifting the civil date by a day for anyone east of Greenwich. The tab should be
 * formatted as plain text, but formatting is a human step that gets skipped, so
 * convert defensively here too.
 */
function cellToValue(header, v) {
  if (v instanceof Date) {
    return DATE_COLUMNS[header]
      ? Utilities.formatDate(v, tz(), 'yyyy-MM-dd')
      : Utilities.formatDate(v, tz(), "yyyy-MM-dd'T'HH:mm:ssXXX");
  }
  if (v === '') return null;
  return v;
}

/** Read a tab as objects keyed by HEADER NAME, so reordering columns cannot break it. */
function readTable(name) {
  var values = sheet(name).getDataRange().getValues();
  if (values.length === 0) return { headers: [], rows: [] };

  var headers = values[0].map(function (h) { return String(h).trim(); });
  var rows = [];
  for (var i = 1; i < values.length; i++) {
    var row = values[i];
    // Skip fully blank rows left behind by manual editing.
    if (row.join('') === '') continue;
    var obj = {};
    for (var c = 0; c < headers.length; c++) {
      obj[headers[c]] = cellToValue(headers[c], row[c]);
    }
    obj.__row = i + 1; // 1-based sheet row, for updates
    rows.push(obj);
  }
  return { headers: headers, rows: rows };
}

function assertHeaders(actual, expected, tabName) {
  for (var i = 0; i < expected.length; i++) {
    if (actual.indexOf(expected[i]) === -1) {
      abort('INTERNAL', 'Tab ' + tabName + ' is missing column: ' + expected[i]);
    }
  }
}

/** Lay an object out in the tab's real column order. */
function toRow(headers, obj) {
  return headers.map(function (h) {
    var v = obj[h];
    return v === null || v === undefined ? '' : v;
  });
}

function num(v, fallback) {
  var n = Number(v);
  return isFinite(n) ? n : fallback;
}

// ---------------------------------------------------------------------------
// Validation
// ---------------------------------------------------------------------------

var ISO_RE = /^\d{4}-\d{2}-\d{2}$/;

function requireISODate(v, field) {
  if (typeof v !== 'string' || !ISO_RE.test(v)) {
    abort('VALIDATION', field + ' must be a YYYY-MM-DD date, got: ' + JSON.stringify(v));
  }
  return v;
}

function validateSubscription(s) {
  if (!s.id) abort('VALIDATION', 'id is required');
  if (!s.name || !String(s.name).trim()) abort('VALIDATION', 'name is required');
  if (CYCLES.indexOf(s.cycle) === -1) abort('VALIDATION', 'cycle must be one of ' + CYCLES.join(', '));
  requireISODate(s.anchor_date, 'anchor_date');
  if (!isFinite(Number(s.expected_amount)) || Number(s.expected_amount) < 0) {
    abort('VALIDATION', 'expected_amount must be a non-negative number');
  }
  if (s.currency && s.currency !== 'PKR') abort('VALIDATION', 'only PKR is supported');
  if (s.status && ['active', 'removed'].indexOf(s.status) === -1) {
    abort('VALIDATION', 'status must be active or removed');
  }
  if (s.date_removed) requireISODate(s.date_removed, 'date_removed');
}

// ---------------------------------------------------------------------------
// Occurrence generation (server-side mirror)
//
// Duplicated from src/lib/occurrences.js because Apps Script cannot import the
// client bundle. Only freeze-history needs it. Kept deliberately minimal, and it
// must obey the same rule as the client: occurrence n is computed from the
// ORIGINAL anchor, never by stepping from n-1, so a February clamp cannot persist.
// ---------------------------------------------------------------------------

function isLeap(y) { return (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0; }

function daysInMonth(y, m) {
  var lengths = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
  return m === 2 && isLeap(y) ? 29 : lengths[m - 1];
}

function parseISOParts(s) {
  return { y: Number(s.slice(0, 4)), m: Number(s.slice(5, 7)), d: Number(s.slice(8, 10)) };
}

function formatParts(p) {
  var mm = p.m < 10 ? '0' + p.m : String(p.m);
  var dd = p.d < 10 ? '0' + p.d : String(p.d);
  return p.y + '-' + mm + '-' + dd;
}

function clampedMonthShift(anchor, months) {
  var total = anchor.y * 12 + (anchor.m - 1) + months;
  var ny = Math.floor(total / 12);
  var nm = ((total % 12) + 12) % 12 + 1;
  return { y: ny, m: nm, d: Math.min(anchor.d, daysInMonth(ny, nm)) };
}

function addDaysParts(p, n) {
  var dt = new Date(Date.UTC(p.y, p.m - 1, p.d));
  dt.setUTCDate(dt.getUTCDate() + n);
  return { y: dt.getUTCFullYear(), m: dt.getUTCMonth() + 1, d: dt.getUTCDate() };
}

/** All occurrence dates in [from, to] inclusive. */
function occurrencesBetween(sub, from, to) {
  var anchor = parseISOParts(sub.anchor_date);
  var out = [];
  var lo = from < sub.anchor_date ? sub.anchor_date : from;
  if (lo > to) return out;

  for (var n = 0; n < 5000; n++) {
    var p = sub.cycle === 'weekly'
      ? addDaysParts(anchor, 7 * n)
      : clampedMonthShift(anchor, MONTHS_PER_CYCLE[sub.cycle] * n);
    var iso = formatParts(p);
    if (iso > to) break;
    if (iso >= lo) out.push(iso);
  }
  return out;
}

// ---------------------------------------------------------------------------
// Handlers
// ---------------------------------------------------------------------------

function handleGetAll() {
  var subs = readTable(SHEET_SUBSCRIPTIONS);
  var pays = readTable(SHEET_PAYMENTS);
  assertHeaders(subs.headers, SUBSCRIPTION_HEADERS, SHEET_SUBSCRIPTIONS);
  assertHeaders(pays.headers, PAYMENT_HEADERS, SHEET_PAYMENTS);

  // Sheets enforces no uniqueness on (subscription_id, cycle_date). Report
  // duplicates rather than let a stale row quietly shadow the real one.
  var seen = {};
  var duplicates = 0;
  pays.rows.forEach(function (p) {
    var k = p.subscription_id + '|' + p.cycle_date;
    if (seen[k]) duplicates++;
    seen[k] = true;
  });

  return {
    subscriptions: subs.rows,
    payments: pays.rows,
    headers: { subscriptions: subs.headers, payments: pays.headers },
    duplicatePayments: duplicates,
  };
}

function findSubscriptionRow(table, id) {
  for (var i = 0; i < table.rows.length; i++) {
    if (String(table.rows[i].id) === String(id)) return table.rows[i];
  }
  return null;
}

function handleUpsertSubscription(payload) {
  validateSubscription(payload);
  var table = readTable(SHEET_SUBSCRIPTIONS);
  assertHeaders(table.headers, SUBSCRIPTION_HEADERS, SHEET_SUBSCRIPTIONS);
  var s = sheet(SHEET_SUBSCRIPTIONS);
  var existing = findSubscriptionRow(table, payload.id);

  var record = {
    id: payload.id,
    name: String(payload.name).trim(),
    expected_amount: num(payload.expected_amount, 0),
    currency: payload.currency || 'PKR',
    cycle: payload.cycle,
    anchor_date: payload.anchor_date,
    lead_time_days: num(payload.lead_time_days, 0),
    buffer_pct: num(payload.buffer_pct, 5),
    drift_tolerance_days: num(payload.drift_tolerance_days, 0),
    status: payload.status || 'active',
    date_added: payload.date_added || todayISO(),
    date_removed: payload.date_removed || null,
  };

  if (existing) {
    record.date_added = existing.date_added || record.date_added;
    s.getRange(existing.__row, 1, 1, table.headers.length).setValues([toRow(table.headers, record)]);
  } else {
    s.appendRow(toRow(table.headers, record));
  }
  return { subscription: record, created: !existing };
}

/**
 * Patch a subscription, freezing priced history first when the amount changes.
 *
 * expected_amount is a single mutable cell that also prices every past
 * assumed-paid cycle. Without this, raising a price retroactively rewrites what
 * past months claim you paid — silently, and visibly on the calendar.
 */
function handleUpdateSubscription(payload) {
  if (!payload.id) abort('VALIDATION', 'id is required');
  var patch = payload.patch || {};

  var table = readTable(SHEET_SUBSCRIPTIONS);
  assertHeaders(table.headers, SUBSCRIPTION_HEADERS, SHEET_SUBSCRIPTIONS);
  var existing = findSubscriptionRow(table, payload.id);
  if (!existing) abort('NOT_FOUND', 'No subscription with id ' + payload.id);

  var merged = {};
  SUBSCRIPTION_HEADERS.forEach(function (h) { merged[h] = existing[h]; });
  Object.keys(patch).forEach(function (k) {
    if (SUBSCRIPTION_HEADERS.indexOf(k) !== -1) merged[k] = patch[k];
  });
  validateSubscription(merged);

  var oldAmount = num(existing.expected_amount, 0);
  var newAmount = num(merged.expected_amount, oldAmount);
  var frozen = 0;
  if (oldAmount !== newAmount) {
    frozen = freezeHistory(existing, oldAmount);
  }

  var s = sheet(SHEET_SUBSCRIPTIONS);
  s.getRange(existing.__row, 1, 1, table.headers.length).setValues([toRow(table.headers, merged)]);
  return { subscription: merged, frozenCycles: frozen };
}

/**
 * Materialize `paid` rows at `amount` for every PAST occurrence that has no
 * override yet, so those cycles keep the price that was actually in force.
 *
 * This technically breaks the "sparse / override-only" invariant, but that rule
 * exists so nobody hand-maintains a row per cycle — which still holds, since these
 * are written automatically and only at the moment a price changes.
 */
function freezeHistory(sub, amount) {
  var today = todayISO();
  var dates = occurrencesBetween(sub, sub.anchor_date, today).filter(function (d) {
    return d < today; // today's charge hasn't necessarily happened yet
  });
  if (dates.length === 0) return 0;

  var table = readTable(SHEET_PAYMENTS);
  assertHeaders(table.headers, PAYMENT_HEADERS, SHEET_PAYMENTS);

  var covered = {};
  table.rows.forEach(function (p) {
    if (String(p.subscription_id) === String(sub.id)) covered[p.cycle_date] = true;
  });

  var stamp = nowISO();
  var newRows = dates
    .filter(function (d) { return !covered[d]; })
    .map(function (d) {
      return toRow(table.headers, {
        subscription_id: sub.id,
        cycle_date: d,
        status: 'paid',
        actual_amount: amount,
        note: 'auto: price changed; frozen at previous amount',
        updated_at: stamp,
      });
    });

  if (newRows.length === 0) return 0;
  // One batched write rather than N appendRow calls.
  sheet(SHEET_PAYMENTS)
    .getRange(table.rows.length + 2, 1, newRows.length, table.headers.length)
    .setValues(newRows);
  return newRows.length;
}

function handleRemoveSubscription(payload) {
  if (!payload.id) abort('VALIDATION', 'id is required');
  var on = payload.on || todayISO();
  requireISODate(on, 'on');

  var table = readTable(SHEET_SUBSCRIPTIONS);
  var existing = findSubscriptionRow(table, payload.id);
  if (!existing) abort('NOT_FOUND', 'No subscription with id ' + payload.id);

  var merged = {};
  SUBSCRIPTION_HEADERS.forEach(function (h) { merged[h] = existing[h]; });
  merged.status = 'removed';
  merged.date_removed = on;

  sheet(SHEET_SUBSCRIPTIONS)
    .getRange(existing.__row, 1, 1, table.headers.length)
    .setValues([toRow(table.headers, merged)]);
  return { subscription: merged };
}

function findPaymentRow(table, subId, cycleDate) {
  // Last match wins, mirroring the client's index. Duplicates shouldn't exist,
  // but Sheets can't enforce that, so pick deterministically.
  var found = null;
  for (var i = 0; i < table.rows.length; i++) {
    var p = table.rows[i];
    if (String(p.subscription_id) === String(subId) && p.cycle_date === cycleDate) found = p;
  }
  return found;
}

function handleSetPaymentOverride(payload) {
  if (!payload.subscription_id) abort('VALIDATION', 'subscription_id is required');
  requireISODate(payload.cycle_date, 'cycle_date');
  if (['paid', 'failed', 'skipped'].indexOf(payload.status) === -1) {
    abort('VALIDATION', 'status must be paid, failed or skipped');
  }
  if (payload.actual_amount !== null && payload.actual_amount !== undefined && payload.actual_amount !== '') {
    if (!isFinite(Number(payload.actual_amount)) || Number(payload.actual_amount) < 0) {
      abort('VALIDATION', 'actual_amount must be a non-negative number');
    }
  }

  var subs = readTable(SHEET_SUBSCRIPTIONS);
  if (!findSubscriptionRow(subs, payload.subscription_id)) {
    abort('NOT_FOUND', 'No subscription with id ' + payload.subscription_id);
  }

  var table = readTable(SHEET_PAYMENTS);
  assertHeaders(table.headers, PAYMENT_HEADERS, SHEET_PAYMENTS);
  var existing = findPaymentRow(table, payload.subscription_id, payload.cycle_date);

  var hasAmount = payload.actual_amount !== null && payload.actual_amount !== undefined && payload.actual_amount !== '';
  var record = {
    subscription_id: payload.subscription_id,
    cycle_date: payload.cycle_date,
    status: payload.status,
    actual_amount: hasAmount ? num(payload.actual_amount, null) : null,
    note: payload.note || '',
    updated_at: nowISO(),
  };

  var s = sheet(SHEET_PAYMENTS);
  if (existing) {
    s.getRange(existing.__row, 1, 1, table.headers.length).setValues([toRow(table.headers, record)]);
  } else {
    s.appendRow(toRow(table.headers, record));
  }
  return { payment: record, created: !existing };
}

/** Delete an override so the cycle reverts to the assumed-paid default. */
function handleClearPaymentOverride(payload) {
  if (!payload.subscription_id) abort('VALIDATION', 'subscription_id is required');
  requireISODate(payload.cycle_date, 'cycle_date');

  var table = readTable(SHEET_PAYMENTS);
  var s = sheet(SHEET_PAYMENTS);

  // Delete bottom-up: removing a row shifts every row below it up by one.
  var deleted = 0;
  for (var i = table.rows.length - 1; i >= 0; i--) {
    var p = table.rows[i];
    if (String(p.subscription_id) === String(payload.subscription_id) && p.cycle_date === payload.cycle_date) {
      s.deleteRow(p.__row);
      deleted++;
    }
  }
  return { deleted: deleted };
}
