import { useMemo } from 'react';
import { useStore } from '../data/store.jsx';
import { computeTopUp, findNextDue } from '../lib/summary.js';
import { activeSubscriptions } from '../api/schema.js';
import { formatDate, formatMoney, relativeAge, CYCLE_LABELS } from '../theme.js';
import OccurrencePill from '../components/OccurrencePill.jsx';
import SyncBanner from '../components/SyncBanner.jsx';

/**
 * The headline: how much to top up, and by when.
 *
 * The deadline is the earliest topUpByDate across everything in the window, which
 * is not necessarily the nearest charge — a later charge with a longer lead time
 * needs the money sooner.
 */
export default function Home({ onOpenCalendar, onOpenSubscription, onAdd }) {
  const { subscriptions, payments, today, syncState, fetchedAt, refresh } = useStore();

  const { summary, next, error } = useMemo(() => {
    const subs = activeSubscriptions(subscriptions);
    try {
      return {
        summary: computeTopUp(subs, payments, today),
        next: findNextDue(subs, today),
        error: null,
      };
    } catch (err) {
      // computeTopUp refuses to sum mixed currencies rather than report a wrong
      // total. Surface that instead of rendering a number that isn't real.
      return { summary: null, next: null, error: err };
    }
  }, [subscriptions, payments, today]);

  return (
    <div className="app">
      <div className="header">
        <h1>Subscriptions</h1>
        <div className="row">
          {/* iOS standalone has no pull-to-refresh, so this button is the only
              way to force a sync. It is not optional. */}
          <button
            className="btn btn-ghost"
            onClick={() => refresh({ force: true })}
            disabled={syncState === 'loading'}
            aria-label="Refresh"
          >
            {syncState === 'loading' ? '…' : '↻'}
          </button>
          <button className="btn btn-primary" onClick={onAdd}>
            Add
          </button>
        </div>
      </div>

      <SyncBanner />

      {error ? (
        <div className="banner banner-error">{error.message}</div>
      ) : (
        <div className="card" style={{ marginBottom: 14 }}>
          <p className="dim">Top up in the next 7 days</p>
          <p className="summary-amount">{formatMoney(summary.total)}</p>

          {summary.topUpByDate ? (
            <p className={`summary-by ${summary.overdue ? 'summary-overdue' : ''}`}>
              {summary.overdue
                ? 'Needed now — a lead time has already passed'
                : `by ${formatDate(summary.topUpByDate, { withYear: false })}`}
            </p>
          ) : (
            <p className="summary-by">Nothing due this week.</p>
          )}
        </div>
      )}

      {summary?.nearest && (
        <div style={{ marginBottom: 14 }}>
          <p className="dim" style={{ marginBottom: 6 }}>
            Next up
          </p>
          <OccurrencePill
            occ={summary.nearest}
            onClick={() => onOpenSubscription(summary.nearest.subscriptionId, summary.nearest.dueDate)}
          />
        </div>
      )}

      {!summary?.nearest && next && (
        <div style={{ marginBottom: 14 }}>
          <p className="dim" style={{ marginBottom: 6 }}>
            Next up
          </p>
          <button className="occ" onClick={() => onOpenSubscription(next.subscriptionId, next.dueDate)}>
            <span className="occ-swatch" style={{ background: 'var(--accent)' }} />
            <span style={{ flex: 1 }}>
              <span className="occ-name">{next.name}</span>
              <span className="occ-meta" style={{ display: 'block' }}>
                {formatDate(next.dueDate, { withYear: true })}
              </span>
            </span>
            <span className="occ-amount">{formatMoney(next.expectedAmount)}</span>
          </button>
        </div>
      )}

      {summary?.included?.length > 1 && (
        <div className="stack" style={{ marginBottom: 14 }}>
          <p className="dim">Due this week</p>
          {summary.included.map((occ) => (
            <OccurrencePill
              key={`${occ.subscriptionId}|${occ.dueDate}`}
              occ={occ}
              onClick={() => onOpenSubscription(occ.subscriptionId, occ.dueDate)}
            />
          ))}
        </div>
      )}

      <SubscriptionList subscriptions={subscriptions} onOpen={onOpenSubscription} />

      <div className="row" style={{ marginTop: 18, justifyContent: 'space-between' }}>
        <button className="btn" onClick={onOpenCalendar}>
          Calendar
        </button>
        <span className="dim">Synced {relativeAge(fetchedAt)}</span>
      </div>
    </div>
  );
}

function SubscriptionList({ subscriptions, onOpen }) {
  const active = activeSubscriptions(subscriptions);
  if (active.length === 0) {
    return <div className="empty-state">No subscriptions yet. Add one to get started.</div>;
  }

  return (
    <div className="stack">
      <p className="dim">All subscriptions</p>
      {active.map((s) => (
        <button key={s.id} className="occ" onClick={() => onOpen(s.id)}>
          <span className="occ-swatch" style={{ background: 'var(--border)' }} />
          <span style={{ flex: 1 }}>
            <span className="occ-name">{s.name}</span>
            <span className="occ-meta" style={{ display: 'block' }}>
              {CYCLE_LABELS[s.cycle]}
            </span>
          </span>
          <span className="occ-amount">{formatMoney(s.expected_amount)}</span>
        </button>
      ))}
    </div>
  );
}
