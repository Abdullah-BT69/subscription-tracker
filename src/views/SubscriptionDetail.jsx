import { useMemo, useState } from 'react';
import { useStore } from '../data/store.jsx';
import { generateOccurrences } from '../lib/occurrences.js';
import { buildPaymentIndex, resolveOccurrence } from '../lib/resolve.js';
import { addDaysISO, compareISO } from '../lib/dates.js';
import { CYCLE_LABELS, STATE_LABELS, STATE_COLORS, formatDate, formatMoney } from '../theme.js';
import OccurrencePill from '../components/OccurrencePill.jsx';

/**
 * One subscription: its fields, its history, and the per-cycle override actions.
 *
 * Editing is deliberately noisy about two things, because both quietly damage data:
 * changing the amount reprices history (the server freezes it first), and changing
 * the cycle or anchor orphans every existing override.
 */
export default function SubscriptionDetail({ id, focusDate, onBack }) {
  const store = useStore();
  const { subscriptions, payments, today } = store;
  const sub = subscriptions.find((s) => s.id === id);

  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState(null);

  const occurrences = useMemo(() => {
    if (!sub) return [];
    const from = addDaysISO(today, -365);
    const to = addDaysISO(today, 365);
    const { index } = buildPaymentIndex(payments);
    try {
      return generateOccurrences(sub, { from, to, today })
        .map((occ) => resolveOccurrence(occ, sub, index, today))
        .sort((a, b) => compareISO(b.dueDate, a.dueDate)); // newest first
    } catch {
      return [];
    }
  }, [sub, payments, today]);

  if (!sub) {
    return (
      <div className="app">
        <button className="btn btn-ghost" onClick={onBack}>
          ‹ Back
        </button>
        <div className="empty-state">That subscription no longer exists.</div>
      </div>
    );
  }

  const run = async (fn) => {
    setBusy(true);
    setErr(null);
    try {
      await fn();
    } catch (e) {
      setErr(e);
    } finally {
      setBusy(false);
    }
  };

  const remove = () => {
    if (!confirm(`Remove ${sub.name}? History is kept; no future charges will be shown.`)) return;
    run(() => store.removeSubscription(sub.id, today).then(onBack));
  };

  return (
    <div className="app">
      <div className="header">
        <button className="btn btn-ghost" onClick={onBack} aria-label="Back">
          ‹ Back
        </button>
        <h2>{sub.name}</h2>
        <button className="btn btn-ghost" onClick={() => setEditing((e) => !e)}>
          {editing ? 'Cancel' : 'Edit'}
        </button>
      </div>

      {err && <div className="banner banner-error">{err.message}</div>}
      {sub.status === 'removed' && (
        <div className="banner">Removed on {formatDate(sub.date_removed, { withYear: true })}.</div>
      )}

      {editing ? (
        <EditForm
          sub={sub}
          busy={busy}
          onCancel={() => setEditing(false)}
          onSave={(patch) => run(() => store.patchSubscription(sub.id, patch).then(() => setEditing(false)))}
        />
      ) : (
        <Facts sub={sub} />
      )}

      {!editing && sub.status !== 'removed' && (
        <button className="btn btn-danger" style={{ marginTop: 12, width: '100%' }} onClick={remove} disabled={busy}>
          Remove subscription
        </button>
      )}

      <div className="stack" style={{ marginTop: 22 }}>
        <p className="dim">History and upcoming</p>
        {occurrences.length === 0 && <div className="empty-state">No charges in the last or next year.</div>}
        {occurrences.map((occ) => (
          <CycleRow
            key={occ.dueDate}
            occ={occ}
            sub={sub}
            store={store}
            defaultOpen={occ.dueDate === focusDate}
          />
        ))}
      </div>
    </div>
  );
}

function Facts({ sub }) {
  const rows = [
    ['Amount', formatMoney(sub.expected_amount)],
    ['Cycle', CYCLE_LABELS[sub.cycle]],
    ['Anchor date', formatDate(sub.anchor_date, { withYear: true })],
    ['Lead time', `${sub.lead_time_days} day${sub.lead_time_days === 1 ? '' : 's'}`],
    ['Buffer', `${sub.buffer_pct}%`],
    ['Drift tolerance', `${sub.drift_tolerance_days} day${sub.drift_tolerance_days === 1 ? '' : 's'}`],
    ['Added', formatDate(sub.date_added, { withYear: true })],
  ];

  return (
    <div className="card stack">
      {rows.map(([label, value]) => (
        <div className="row-between" key={label}>
          <span className="dim">{label}</span>
          <span>{value}</span>
        </div>
      ))}
    </div>
  );
}

function EditForm({ sub, busy, onSave, onCancel }) {
  const [name, setName] = useState(sub.name);
  const [amount, setAmount] = useState(String(sub.expected_amount));
  const [lead, setLead] = useState(String(sub.lead_time_days));
  const [buffer, setBuffer] = useState(String(sub.buffer_pct));
  const [drift, setDrift] = useState(String(sub.drift_tolerance_days));

  const amountChanged = Number(amount) !== Number(sub.expected_amount);

  return (
    <form
      className="card stack"
      onSubmit={(e) => {
        e.preventDefault();
        onSave({
          name: name.trim(),
          expected_amount: Number(amount),
          lead_time_days: Number(lead),
          buffer_pct: Number(buffer),
          drift_tolerance_days: Number(drift),
        });
      }}
    >
      <Field label="Name">
        <input value={name} onChange={(e) => setName(e.target.value)} required />
      </Field>

      <Field label="Expected amount (PKR)">
        <input type="number" inputMode="decimal" min="0" step="1" value={amount} onChange={(e) => setAmount(e.target.value)} required />
        {amountChanged && (
          <p className="hint hint-warn">
            Past cycles will be frozen at {formatMoney(sub.expected_amount)} so history keeps
            the price you actually paid.
          </p>
        )}
      </Field>

      <div className="grid-2">
        <Field label="Lead time (days)">
          <input type="number" inputMode="numeric" min="0" value={lead} onChange={(e) => setLead(e.target.value)} />
        </Field>
        <Field label="Buffer (%)">
          <input type="number" inputMode="numeric" min="0" value={buffer} onChange={(e) => setBuffer(e.target.value)} />
        </Field>
      </div>

      <Field label="Drift tolerance (days)">
        <input type="number" inputMode="numeric" min="0" value={drift} onChange={(e) => setDrift(e.target.value)} />
        <p className="hint">How many days early the biller might charge.</p>
      </Field>

      {/* cycle and anchor_date are intentionally not editable here: both key the
          Payments overrides by cycle_date, so changing either would strand every
          existing override as an invisible orphan. Remove and re-add instead. */}
      <p className="hint">
        Cycle and anchor date can’t be changed — existing history is keyed to them.
        Remove this subscription and add it again instead.
      </p>

      <div className="row">
        <button className="btn btn-primary" type="submit" disabled={busy} style={{ flex: 1 }}>
          {busy ? 'Saving…' : 'Save'}
        </button>
        <button className="btn" type="button" onClick={onCancel} disabled={busy}>
          Cancel
        </button>
      </div>
    </form>
  );
}

/** One billing cycle, expandable into the override actions. */
function CycleRow({ occ, sub, store, defaultOpen }) {
  const [open, setOpen] = useState(defaultOpen);
  const [busy, setBusy] = useState(false);
  const [amount, setAmount] = useState(String(occ.amount));
  const [err, setErr] = useState(null);

  const hasOverride = occ.state !== 'assumed-paid' && occ.state !== 'upcoming';

  const act = async (fn) => {
    setBusy(true);
    setErr(null);
    try {
      await fn();
    } catch (e) {
      setErr(e);
    } finally {
      setBusy(false);
    }
  };

  const mark = (status, actual_amount = null) =>
    act(() =>
      store.setOverride({
        subscription_id: sub.id,
        cycle_date: occ.dueDate,
        status,
        actual_amount,
        note: '',
      }),
    );

  return (
    <div>
      <OccurrencePill occ={occ} onClick={() => setOpen((o) => !o)} />

      {open && (
        <div className="card stack" style={{ marginTop: 6 }}>
          {err && <p className="error-text">{err.message}</p>}

          <div className="row-between">
            <span className="dim">Status</span>
            <span style={{ color: STATE_COLORS[occ.state] }}>{STATE_LABELS[occ.state]}</span>
          </div>

          {occ.topUpByDate !== occ.dueDate && (
            <div className="row-between">
              <span className="dim">Top up by</span>
              <span>{formatDate(occ.topUpByDate, { withYear: true })}</span>
            </div>
          )}

          <div className="row" style={{ flexWrap: 'wrap' }}>
            <button className="btn" onClick={() => mark('paid')} disabled={busy}>
              Paid
            </button>
            <button className="btn btn-danger" onClick={() => mark('failed')} disabled={busy}>
              Failed
            </button>
            <button className="btn" onClick={() => mark('skipped')} disabled={busy}>
              Skipped
            </button>
          </div>

          <Field label="Actual amount charged (PKR)">
            <div className="row">
              <input
                type="number"
                inputMode="decimal"
                min="0"
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
              />
              <button
                className="btn"
                onClick={() => mark(occ.state === 'failed' ? 'failed' : 'paid', Number(amount))}
                disabled={busy}
              >
                Set
              </button>
            </div>
          </Field>

          {hasOverride && (
            <button
              className="btn btn-ghost"
              onClick={() => act(() => store.clearOverride(sub.id, occ.dueDate))}
              disabled={busy}
            >
              Clear override (back to assumed)
            </button>
          )}
        </div>
      )}
    </div>
  );
}

function Field({ label, children }) {
  return (
    <label className="field">
      <span className="label">{label}</span>
      {children}
    </label>
  );
}
