import { useMemo, useState } from 'react';
import { useStore } from '../data/store.jsx';
import { resolveRange, groupByDate } from '../lib/resolve.js';
import { formatISO, daysInMonth, parseISO, mondayIndex } from '../lib/dates.js';
import { STATE_COLORS, STATE_LABELS, formatMonthTitle, formatDate } from '../theme.js';
import OccurrencePill from '../components/OccurrencePill.jsx';
import SyncBanner from '../components/SyncBanner.jsx';

const DOW = ['M', 'T', 'W', 'T', 'F', 'S', 'S'];

export default function Calendar({ onBack, onOpenSubscription }) {
  const { subscriptions, payments, today } = useStore();
  const [cursor, setCursor] = useState(() => {
    const { y, m } = parseISO(today);
    return { y, m };
  });
  const [selected, setSelected] = useState(null);

  const { y, m } = cursor;
  const first = formatISO({ y, m, d: 1 });
  const last = formatISO({ y, m, d: daysInMonth(y, m) });

  const { byDate, error } = useMemo(() => {
    try {
      const resolved = resolveRange(subscriptions, payments, { from: first, to: last, today });
      return { byDate: groupByDate(resolved), error: null };
    } catch (err) {
      return { byDate: new Map(), error: err };
    }
  }, [subscriptions, payments, first, last, today]);

  const shift = (delta) => {
    const total = y * 12 + (m - 1) + delta;
    setCursor({ y: Math.floor(total / 12), m: (((total % 12) + 12) % 12) + 1 });
    setSelected(null);
  };

  const leading = mondayIndex(first);
  const days = daysInMonth(y, m);
  const selectedItems = selected ? (byDate.get(selected) ?? []) : [];

  return (
    <div className="app">
      <div className="header">
        <button className="btn btn-ghost" onClick={onBack} aria-label="Back">
          ‹ Back
        </button>
        <h2>{formatMonthTitle(y, m)}</h2>
        <div className="row">
          <button className="btn btn-ghost btn-icon" onClick={() => shift(-1)} aria-label="Previous month">
            ‹
          </button>
          <button className="btn btn-ghost btn-icon" onClick={() => shift(1)} aria-label="Next month">
            ›
          </button>
        </div>
      </div>

      <SyncBanner />
      {error && <div className="banner banner-error">{error.message}</div>}

      <div className="cal-grid" style={{ marginBottom: 12 }}>
        {DOW.map((d, i) => (
          <div className="cal-dow" key={i}>
            {d}
          </div>
        ))}

        {Array.from({ length: leading }, (_, i) => (
          <div className="cal-cell empty" key={`pad-${i}`} />
        ))}

        {Array.from({ length: days }, (_, i) => {
          const iso = formatISO({ y, m, d: i + 1 });
          const items = byDate.get(iso) ?? [];
          const isToday = iso === today;
          return (
            <button
              key={iso}
              className={`cal-cell ${items.length ? 'has-items' : ''} ${isToday ? 'today' : ''}`}
              onClick={() => items.length && setSelected(iso === selected ? null : iso)}
              style={selected === iso ? { borderColor: 'var(--text)' } : undefined}
            >
              <span className="cal-daynum">{i + 1}</span>
              <span className="cal-dots">
                {items.slice(0, 4).map((occ) => (
                  <span
                    key={`${occ.subscriptionId}|${occ.dueDate}`}
                    className={`cal-dot ${occ.isAmbush ? 'ambush' : ''}`}
                    style={{ background: STATE_COLORS[occ.state] }}
                  />
                ))}
              </span>
            </button>
          );
        })}
      </div>

      <div className="legend" style={{ marginBottom: 16 }}>
        {Object.entries(STATE_LABELS).map(([state, label]) => (
          <span className="legend-item" key={state}>
            <span className="cal-dot" style={{ background: STATE_COLORS[state] }} />
            {label}
          </span>
        ))}
        <span className="legend-item">
          <span className="cal-dot ambush" style={{ background: STATE_COLORS.upcoming }} />
          Quarterly/yearly
        </span>
      </div>

      {selected ? (
        <div className="stack">
          <p className="dim">{formatDate(selected, { withYear: true })}</p>
          {selectedItems.map((occ) => (
            <OccurrencePill
              key={`${occ.subscriptionId}|${occ.dueDate}`}
              occ={occ}
              showDate={false}
              onClick={() => onOpenSubscription(occ.subscriptionId, occ.dueDate)}
            />
          ))}
        </div>
      ) : (
        <p className="dim" style={{ textAlign: 'center' }}>
          Tap a date to see its charges.
        </p>
      )}
    </div>
  );
}
