/**
 * Apps Script API client.
 *
 * Every request is deliberately a CORS "simple request": POST, no custom headers,
 * Content-Type text/plain. Apps Script has no doOptions and cannot answer a
 * preflight, so an `Authorization` header — or a Content-Type of application/json —
 * would make the browser preflight and the request would fail outright. The body is
 * JSON regardless; only the declared type is a fiction.
 */

export const API_URL = import.meta.env.VITE_API_URL ?? '';

/** A failure with a stable code, so callers can branch without parsing messages. */
export class ApiError extends Error {
  constructor(code, message, { retryable = false } = {}) {
    super(message);
    this.name = 'ApiError';
    this.code = code;
    this.retryable = retryable;
  }
}

const RETRYABLE = new Set(['NETWORK', 'BUSY', 'INTERNAL']);

export async function call(action, payload = {}, { token, url = API_URL, signal } = {}) {
  if (!url) throw new ApiError('CONFIG', 'API URL is not configured. Set VITE_API_URL.');
  if (!token) throw new ApiError('UNAUTHORIZED', 'No API token.');

  let res;
  try {
    res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify({ token, action, payload }),
      redirect: 'follow', // /exec 302s to script.googleusercontent.com
      signal,
    });
  } catch (err) {
    if (err?.name === 'AbortError') throw err;
    // navigator.onLine lies (captive portals, any interface being up), so a
    // rejected fetch is the only honest offline signal.
    throw new ApiError('NETWORK', 'Could not reach the server.', { retryable: true });
  }

  const text = await res.text();

  // Apps Script answers 200 with an HTML login page when the deployment access is
  // misconfigured, and an HTML error page on an uncaught exception. Parsing blind
  // would throw a SyntaxError from somewhere unhelpful.
  let body;
  try {
    body = JSON.parse(text);
  } catch {
    const looksLikeLogin = /<html|accounts\.google\.com|Sign in/i.test(text);
    throw new ApiError(
      'CONFIG',
      looksLikeLogin
        ? 'The API returned a login page. Redeploy the web app with access set to "Anyone".'
        : `The API returned a non-JSON response (HTTP ${res.status}).`,
    );
  }

  if (!body.ok) {
    const code = body.error?.code ?? 'INTERNAL';
    throw new ApiError(code, body.error?.message ?? 'Unknown server error', {
      retryable: RETRYABLE.has(code),
    });
  }

  return body.data;
}

/** Health check — unauthenticated, so it isolates "is the deployment live" from "is my token right". */
export async function ping(url = API_URL) {
  const res = await fetch(url, { method: 'GET', redirect: 'follow' });
  const text = await res.text();
  try {
    return JSON.parse(text);
  } catch {
    throw new ApiError('CONFIG', 'Health check did not return JSON. Check the deployment.');
  }
}

export const getAll = (opts) => call('getAll', {}, opts);
export const upsertSubscription = (sub, opts) => call('upsertSubscription', sub, opts);
export const updateSubscription = (id, patch, opts) => call('updateSubscription', { id, patch }, opts);
export const removeSubscription = (id, on, opts) => call('removeSubscription', { id, on }, opts);
export const setPaymentOverride = (override, opts) => call('setPaymentOverride', override, opts);
export const clearPaymentOverride = (subscription_id, cycle_date, opts) =>
  call('clearPaymentOverride', { subscription_id, cycle_date }, opts);
