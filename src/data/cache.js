/**
 * The localStorage snapshot — the app's offline story.
 *
 * This is a disposable CACHE, not storage. The sheet is the source of truth, which
 * matters on iOS: `navigator.storage.persist()` is a no-op in Safari and a
 * standalone PWA has historically used a different storage partition from the
 * browser, so this can vanish. Nothing may exist only here.
 */

const PREFIX = 'subtrack.v1';
const SNAPSHOT_KEY = `${PREFIX}.snapshot`;
const TOKEN_KEY = `${PREFIX}.token`;
const URL_KEY = `${PREFIX}.url`;

/** Bump to invalidate every cached snapshot after a shape change. */
const SCHEMA_VERSION = 1;

/** Private browsing and full quotas make localStorage throw; degrade rather than crash. */
function safeGet(key) {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function safeSet(key, value) {
  try {
    localStorage.setItem(key, value);
    return true;
  } catch {
    return false;
  }
}

function safeRemove(key) {
  try {
    localStorage.removeItem(key);
  } catch {
    /* nothing useful to do */
  }
}

/** @returns {{subscriptions, payments, fetchedAt}|null} */
export function loadSnapshot() {
  const raw = safeGet(SNAPSHOT_KEY);
  if (!raw) return null;

  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch {
    safeRemove(SNAPSHOT_KEY);
    return null;
  }

  // A cache is disposable: on a version mismatch, drop it and refetch rather than
  // writing a migration for data the server can just re-send.
  if (parsed?.schemaVersion !== SCHEMA_VERSION) {
    safeRemove(SNAPSHOT_KEY);
    return null;
  }

  return {
    subscriptions: parsed.subscriptions ?? [],
    payments: parsed.payments ?? [],
    fetchedAt: parsed.fetchedAt ?? 0,
  };
}

export function saveSnapshot({ subscriptions, payments }) {
  const fetchedAt = Date.now();
  const ok = safeSet(
    SNAPSHOT_KEY,
    JSON.stringify({ schemaVersion: SCHEMA_VERSION, fetchedAt, subscriptions, payments }),
  );
  return ok ? fetchedAt : null;
}

export const clearSnapshot = () => safeRemove(SNAPSHOT_KEY);

/**
 * The API token lives here rather than in the bundle. Baking it in via a Vite env
 * var would publish it as readable source on GitHub Pages, along with everything it
 * unlocks.
 */
export const loadToken = () => safeGet(TOKEN_KEY) ?? '';
export const saveToken = (token) => safeSet(TOKEN_KEY, token);
export const clearToken = () => safeRemove(TOKEN_KEY);

/** Overrides VITE_API_URL, so the deployment URL can be rotated without a rebuild. */
export const loadUrl = () => safeGet(URL_KEY) ?? '';
export const saveUrl = (url) => safeSet(URL_KEY, url);
