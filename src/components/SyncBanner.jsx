import { useStore } from '../data/store.jsx';
import { relativeAge } from '../theme.js';

/**
 * Surfaces staleness and errors.
 *
 * Cached data is shown rather than hidden when offline — it's stale, not wrong —
 * but the app must say so. Silently presenting week-old numbers as current would
 * be worse than showing nothing.
 */
export default function SyncBanner() {
  const { syncState, error, fetchedAt, problems } = useStore();

  return (
    <>
      {syncState === 'offline' && (
        <div className="banner banner-warn">
          Offline — showing data from {relativeAge(fetchedAt)}. Changes can’t be saved
          right now.
        </div>
      )}

      {syncState === 'error' && error && (
        <div className="banner banner-error">
          {error.code === 'UNAUTHORIZED'
            ? 'That token was rejected. Check the API_TOKEN script property.'
            : error.message}
        </div>
      )}

      {problems.length > 0 && (
        <div className="banner banner-warn">
          {problems.map((p, i) => (
            <div key={i}>{p}</div>
          ))}
        </div>
      )}
    </>
  );
}
