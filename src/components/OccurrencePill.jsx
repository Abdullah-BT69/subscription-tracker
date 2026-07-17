import { STATE_COLORS, STATE_LABELS, formatDate, formatMoney } from '../theme.js';

/** One resolved occurrence as a tappable row. */
export default function OccurrencePill({ occ, onClick, showDate = true }) {
  const color = STATE_COLORS[occ.state];

  return (
    <button
      className={`occ ${occ.state === 'skipped' ? 'skipped' : ''} ${occ.isAmbush ? 'ambush' : ''}`}
      onClick={onClick}
      type="button"
    >
      <span className="occ-swatch" style={{ background: color }} />

      <span style={{ flex: 1, minWidth: 0 }}>
        <span className="occ-name">{occ.name}</span>
        <span className="occ-meta" style={{ display: 'block' }}>
          {showDate && `${formatDate(occ.dueDate)} · `}
          <span style={{ color }}>{STATE_LABELS[occ.state]}</span>
          {occ.isActualAmount && ' · actual'}
        </span>
      </span>

      {occ.isAmbush && <span className="pill pill-ambush">{occ.cycle}</span>}
      <span className="occ-amount">{formatMoney(occ.amount)}</span>
    </button>
  );
}
