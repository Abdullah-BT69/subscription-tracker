/**
 * A stand-in for the Apps Script backend, for local end-to-end testing ONLY.
 *
 * It speaks the same request/response contract as Code.gs (POST, {token, action,
 * payload}, always-200 with an `ok` field) so the real client runs unmodified.
 * It does NOT reimplement freeze-history or validation — it is a fixture, not the
 * backend. Never deployed.
 */
import { createServer } from 'node:http';

const TOKEN = 'test-token';
const TODAY = '2026-07-18';

const subscriptions = [
  {
    id: 'sub-netflix', name: 'Netflix', expected_amount: 1450, currency: 'PKR',
    cycle: 'monthly', anchor_date: '2026-01-31', lead_time_days: 2, buffer_pct: 5,
    drift_tolerance_days: 0, status: 'active', date_added: '2026-01-01', date_removed: null,
  },
  {
    id: 'sub-spotify', name: 'Spotify', expected_amount: 500, currency: 'PKR',
    cycle: 'monthly', anchor_date: '2026-07-20', lead_time_days: 1, buffer_pct: 10,
    drift_tolerance_days: 2, status: 'active', date_added: '2026-02-01', date_removed: null,
  },
  {
    id: 'sub-domain', name: 'Domain renewal', expected_amount: 9000, currency: 'PKR',
    cycle: 'quarterly', anchor_date: '2026-08-10', lead_time_days: 7, buffer_pct: 5,
    drift_tolerance_days: 0, status: 'active', date_added: '2026-01-01', date_removed: null,
  },
];

const payments = [
  { subscription_id: 'sub-netflix', cycle_date: '2026-05-31', status: 'failed', actual_amount: null, note: 'card declined', updated_at: '2026-05-31T10:00:00+05:00' },
  { subscription_id: 'sub-netflix', cycle_date: '2026-06-30', status: 'paid', actual_amount: 1600, note: 'price rise', updated_at: '2026-06-30T10:00:00+05:00' },
];

function findSub(id) { return subscriptions.find((s) => s.id === id); }

const handlers = {
  getAll: () => ({
    subscriptions, payments,
    headers: { subscriptions: Object.keys(subscriptions[0]), payments: Object.keys(payments[0]) },
    duplicatePayments: 0,
  }),
  upsertSubscription: (p) => {
    const i = subscriptions.findIndex((s) => s.id === p.id);
    if (i >= 0) subscriptions[i] = { ...subscriptions[i], ...p };
    else subscriptions.push(p);
    return { subscription: p, created: i < 0 };
  },
  updateSubscription: (p) => {
    const s = findSub(p.id);
    Object.assign(s, p.patch);
    return { subscription: s, frozenCycles: 0 };
  },
  removeSubscription: (p) => {
    const s = findSub(p.id);
    s.status = 'removed';
    s.date_removed = p.on || TODAY;
    return { subscription: s };
  },
  setPaymentOverride: (p) => {
    const rest = payments.filter((r) => !(r.subscription_id === p.subscription_id && r.cycle_date === p.cycle_date));
    payments.length = 0;
    payments.push(...rest, { ...p, updated_at: new Date().toISOString() });
    return { payment: p, created: true };
  },
  clearPaymentOverride: (p) => {
    const rest = payments.filter((r) => !(r.subscription_id === p.subscription_id && r.cycle_date === p.cycle_date));
    const deleted = payments.length - rest.length;
    payments.length = 0;
    payments.push(...rest);
    return { deleted };
  },
};

const send = (res, obj) => {
  res.writeHead(200, { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' });
  res.end(JSON.stringify(obj));
};

createServer((req, res) => {
  if (req.method === 'GET') return send(res, { ok: true, version: 'mock', serverTime: new Date().toISOString() });
  let body = '';
  req.on('data', (c) => (body += c));
  req.on('end', () => {
    let parsed;
    try { parsed = JSON.parse(body); } catch { return send(res, { ok: false, error: { code: 'VALIDATION', message: 'bad json' } }); }
    if (parsed.token !== TOKEN) return send(res, { ok: false, error: { code: 'UNAUTHORIZED', message: 'bad token' } });
    const handler = handlers[parsed.action];
    if (!handler) return send(res, { ok: false, error: { code: 'VALIDATION', message: 'unknown action' } });
    try { send(res, { ok: true, data: handler(parsed.payload || {}), serverTime: new Date().toISOString() }); }
    catch (e) { send(res, { ok: false, error: { code: 'INTERNAL', message: String(e.message) } }); }
  });
}).listen(8788, () => console.log('mock API on http://localhost:8788'));
