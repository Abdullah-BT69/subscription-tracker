import { useState } from 'react';

/**
 * Asks for the API token once and keeps it in localStorage.
 *
 * This exists instead of a VITE_API_TOKEN build variable. GitHub Pages serves the
 * bundle as public source, so a baked-in token would publish read/write access to
 * the sheet to anyone who opened devtools.
 */
export default function TokenGate({ initialUrl, onSubmit }) {
  const [token, setToken] = useState('');
  const [url, setUrl] = useState(initialUrl ?? '');

  const canSubmit = token.trim() && url.trim();

  return (
    <div className="app">
      <div className="header">
        <h1>Subscription Tracker</h1>
      </div>

      <form
        className="card stack"
        onSubmit={(e) => {
          e.preventDefault();
          if (canSubmit) onSubmit(token.trim(), url.trim());
        }}
      >
        <div className="field">
          <label className="label" htmlFor="url">
            Apps Script web app URL
          </label>
          <input
            id="url"
            type="url"
            inputMode="url"
            autoComplete="off"
            placeholder="https://script.google.com/macros/s/…/exec"
            value={url}
            onChange={(e) => setUrl(e.target.value)}
          />
        </div>

        <div className="field">
          <label className="label" htmlFor="token">
            API token
          </label>
          <input
            id="token"
            type="password"
            autoComplete="current-password"
            placeholder="From the API_TOKEN script property"
            value={token}
            onChange={(e) => setToken(e.target.value)}
          />
          <p className="hint">
            Stored on this device only. It is never built into the app, because the code
            is public.
          </p>
        </div>

        <button className="btn btn-primary" type="submit" disabled={!canSubmit}>
          Connect
        </button>
      </form>
    </div>
  );
}
