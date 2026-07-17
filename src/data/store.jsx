/**
 * App state: a cache-first store over the Apps Script API.
 *
 * Reads are stale-while-revalidate. First paint comes from the localStorage
 * snapshot and NEVER waits on the network — Apps Script cold-starts in 2-5s, so
 * blocking on it would make the app feel broken every morning.
 *
 * Writes are optimistic with rollback. There's no offline outbox: reads work
 * offline, writes need the network and say so.
 */

import { createContext, useContext, useEffect, useState, useCallback, useRef, useMemo } from 'react';
import * as api from '../api/client.js';
import { normalizeAll } from '../api/schema.js';
import {
  loadSnapshot,
  saveSnapshot,
  loadToken,
  saveToken,
  clearToken,
  loadUrl,
  saveUrl,
} from './cache.js';
import { todayISO } from '../lib/dates.js';

const StoreContext = createContext(null);

/** Don't refetch on every tab focus; only when the snapshot is actually stale. */
const STALE_AFTER_MS = 60_000;

export function StoreProvider({ children }) {
  const [token, setToken] = useState(loadToken);
  const [url, setUrl] = useState(() => loadUrl() || api.API_URL);
  const [subscriptions, setSubscriptions] = useState([]);
  const [payments, setPayments] = useState([]);
  const [fetchedAt, setFetchedAt] = useState(0);
  const [syncState, setSyncState] = useState('idle'); // idle | stale | loading | fresh | offline | error
  const [error, setError] = useState(null);
  const [problems, setProblems] = useState([]);

  // The clock is read once per mount and passed down, so every pure function
  // downstream stays deterministic and testable.
  const [today, setToday] = useState(() => todayISO());

  const inFlight = useRef(null);

  // Hydrate from cache synchronously on mount — this is the whole offline story.
  useEffect(() => {
    const snap = loadSnapshot();
    if (snap) {
      setSubscriptions(snap.subscriptions);
      setPayments(snap.payments);
      setFetchedAt(snap.fetchedAt);
      setSyncState('stale');
    }
  }, []);

  const refresh = useCallback(
    async ({ force = false } = {}) => {
      if (!token || !url) return;
      if (inFlight.current) return inFlight.current;
      if (!force && fetchedAt && Date.now() - fetchedAt < STALE_AFTER_MS) return;

      setSyncState((s) => (s === 'stale' || s === 'fresh' ? s : 'loading'));
      setError(null);

      const run = (async () => {
        try {
          const data = await api.getAll({ token, url });
          const normalized = normalizeAll(data);
          setSubscriptions(normalized.subscriptions);
          setPayments(normalized.payments);
          setProblems(normalized.problems);
          const at = saveSnapshot(normalized) ?? Date.now();
          setFetchedAt(at);
          setSyncState('fresh');
          setToday(todayISO()); // a long-lived standalone PWA can outlive midnight
        } catch (err) {
          // "offline" (soft: showing cached data) vs "error" (hard: nothing to show)
          // is decided by whether a cache exists, read directly rather than from the
          // fetchedAt state, which a mount-time refresh can capture before the
          // hydration effect has committed it.
          if (err.code === 'NETWORK' && loadSnapshot()) {
            setSyncState('offline'); // cached data is stale, not wrong
          } else {
            setSyncState('error');
          }
          setError(err);
        } finally {
          inFlight.current = null;
        }
      })();

      inFlight.current = run;
      return run;
    },
    [token, url, fetchedAt],
  );

  useEffect(() => {
    refresh();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [token, url]);

  // Revalidate when the app comes back to the foreground. iOS standalone keeps a
  // PWA alive for days, so without this the data silently ages.
  useEffect(() => {
    const onVisible = () => {
      if (document.visibilityState !== 'visible') return;
      setToday(todayISO());
      refresh();
    };
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('online', onVisible);
    return () => {
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('online', onVisible);
    };
  }, [refresh]);

  /**
   * Apply an optimistic change, call the server, roll back on failure.
   *
   * Every action is idempotent server-side (client-generated ids; overrides upsert
   * on a composite key), so a retry after a timeout is harmless.
   */
  const mutate = useCallback(
    async (optimistic, request) => {
      const prevSubs = subscriptions;
      const prevPays = payments;

      const next = optimistic({ subscriptions: prevSubs, payments: prevPays });
      setSubscriptions(next.subscriptions);
      setPayments(next.payments);

      try {
        await request({ token, url });
        // Re-read rather than trust the local guess: freezeHistory can write rows
        // the client never predicted.
        await refresh({ force: true });
      } catch (err) {
        setSubscriptions(prevSubs);
        setPayments(prevPays);
        setError(err);
        throw err;
      }
    },
    [subscriptions, payments, token, url, refresh],
  );

  const actions = useMemo(
    () => ({
      saveSubscription: (sub) =>
        mutate(
          ({ subscriptions: subs, payments: pays }) => ({
            subscriptions: subs.some((s) => s.id === sub.id)
              ? subs.map((s) => (s.id === sub.id ? { ...s, ...sub } : s))
              : [...subs, sub],
            payments: pays,
          }),
          (opts) => api.upsertSubscription(sub, opts),
        ),

      patchSubscription: (id, patch) =>
        mutate(
          ({ subscriptions: subs, payments: pays }) => ({
            subscriptions: subs.map((s) => (s.id === id ? { ...s, ...patch } : s)),
            payments: pays,
          }),
          (opts) => api.updateSubscription(id, patch, opts),
        ),

      removeSubscription: (id, on) =>
        mutate(
          ({ subscriptions: subs, payments: pays }) => ({
            subscriptions: subs.map((s) =>
              s.id === id ? { ...s, status: 'removed', date_removed: on } : s,
            ),
            payments: pays,
          }),
          (opts) => api.removeSubscription(id, on, opts),
        ),

      setOverride: (override) =>
        mutate(
          ({ subscriptions: subs, payments: pays }) => {
            const rest = pays.filter(
              (p) =>
                !(
                  p.subscription_id === override.subscription_id &&
                  p.cycle_date === override.cycle_date
                ),
            );
            return { subscriptions: subs, payments: [...rest, override] };
          },
          (opts) => api.setPaymentOverride(override, opts),
        ),

      clearOverride: (subscription_id, cycle_date) =>
        mutate(
          ({ subscriptions: subs, payments: pays }) => ({
            subscriptions: subs,
            payments: pays.filter(
              (p) => !(p.subscription_id === subscription_id && p.cycle_date === cycle_date),
            ),
          }),
          (opts) => api.clearPaymentOverride(subscription_id, cycle_date, opts),
        ),
    }),
    [mutate],
  );

  const signIn = useCallback((nextToken, nextUrl) => {
    saveToken(nextToken);
    setToken(nextToken);
    if (nextUrl) {
      saveUrl(nextUrl);
      setUrl(nextUrl);
    }
  }, []);

  const signOut = useCallback(() => {
    clearToken();
    setToken('');
  }, []);

  const value = {
    token,
    url,
    subscriptions,
    payments,
    today,
    fetchedAt,
    syncState,
    error,
    problems,
    refresh,
    signIn,
    signOut,
    ...actions,
  };

  return <StoreContext.Provider value={value}>{children}</StoreContext.Provider>;
}

export function useStore() {
  const ctx = useContext(StoreContext);
  if (!ctx) throw new Error('useStore must be used inside StoreProvider');
  return ctx;
}
