import { useState, useMemo } from 'react';
import { useStore } from '../data/store.jsx';
import { CYCLES } from '../lib/occurrences.js';
import { generateOccurrences } from '../lib/occurrences.js';
import { compareISO, addDaysISO } from '../lib/dates.js';
import { CYCLE_LABELS, formatDate } from '../theme.js';

/**
 * Add a subscription.
 *
 * The anchor defaults to the NEXT billing date rather than a past one. Backdating is
 * allowed but warned about: every past occurrence it creates has no override row,
 * and the default-paid rule would silently claim you paid all of them.
 */
export default function AddSubscription({ onBack }) {
  const store = useStore();
  const { today } = store;

  const [name, setName] = useState('');
  const [amount, setAmount] = useState('');
  const [cycle, setCycle] = useState('monthly');
  const [anchor, setAnchor] = useState(today);
  const [lead, setLead] = useState('2');
  const [buffer, setBuffer] = useState('5');
  const [drift, setDrift] = useState('0');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState(null);

  const backdated = compareISO(anchor, today) < 0;

  // Show exactly how many cycles a backdated anchor would silently mark as paid.
  const backdatedCount = useMemo(() => {
    if (!backdated || !name) return 0;
    try {
      return generateOccurrences(
        {
          id: 'preview',
          name,
          expected_amount: Number(amount) || 0,
          cycle,
          anchor_date: anchor,
          lead_time_days: 0,
          buffer_pct: 0,
          drift_tolerance_days: 0,
          status: 'active',
          date_removed: null,
        },
        { from: anchor, to: addDaysISO(today, -1), today },
      ).length;
    } catch {
      return 0;
    }
  }, [backdated, anchor, cycle, today, name, amount]);

  const submit = async (e) => {
    e.preventDefault();
    setBusy(true);
    setErr(null);
    try {
      await store.saveSubscription({
        // A client-generated id is what makes the write idempotent: a retry after a
        // timeout updates the same row instead of creating a duplicate.
        id: crypto.randomUUID(),
        name: name.trim(),
        expected_amount: Number(amount),
        currency: 'PKR',
        cycle,
        anchor_date: anchor,
        lead_time_days: Number(lead) || 0,
        buffer_pct: Number(buffer) || 0,
        drift_tolerance_days: Number(drift) || 0,
        status: 'active',
        date_added: today,
        date_removed: null,
      });
      onBack();
    } catch (e2) {
      setErr(e2);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="app">
      <div className="header">
        <button className="btn btn-ghost" onClick={onBack} aria-label="Back">
          ‹ Back
        </button>
        <h2>Add subscription</h2>
        <span style={{ width: 44 }} />
      </div>

      {err && <div className="banner banner-error">{err.message}</div>}

      <form className="card stack" onSubmit={submit}>
        <Field label="Name">
          <input value={name} onChange={(e) => setName(e.target.value)} placeholder="Spotify" required />
        </Field>

        <Field label="Expected amount (PKR)">
          <input
            type="number"
            inputMode="decimal"
            min="0"
            step="1"
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
            placeholder="1000"
            required
          />
        </Field>

        <div className="field">
          <span className="label">Cycle</span>
          <div className="radios">
            {CYCLES.map((c) => (
              <label key={c} className={`radio ${cycle === c ? 'checked' : ''}`}>
                <input type="radio" name="cycle" value={c} checked={cycle === c} onChange={() => setCycle(c)} />
                {CYCLE_LABELS[c]}
              </label>
            ))}
          </div>
        </div>

        <Field label="Next billing date">
          <input type="date" value={anchor} onChange={(e) => setAnchor(e.target.value)} required />
          {backdated ? (
            <p className="hint hint-warn">
              This date is in the past.{' '}
              {backdatedCount > 0
                ? `${backdatedCount} earlier cycle${backdatedCount === 1 ? '' : 's'} will show as assumed paid.`
                : 'Earlier cycles will show as assumed paid.'}
            </p>
          ) : (
            <p className="hint">Charges repeat from this date. Anchor on the 31st and short months use their last day.</p>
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
          <p className="hint">How many days early the biller might take the money.</p>
        </Field>

        <button className="btn btn-primary" type="submit" disabled={busy}>
          {busy ? 'Saving…' : 'Add subscription'}
        </button>
      </form>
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
