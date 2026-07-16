# Apps Script backend — deployment runbook

This folder is **not** bundled by Vite. It's pasted into the Apps Script editor by hand.

## First-time setup

1. **Create the spreadsheet.** New Google Sheet, name it anything. This is your database.

2. **Open the bound script.** Extensions → Apps Script.

3. **Set the timezone.** Project Settings (gear icon) → Time zone → **Asia/Karachi**.
   If this is wrong, `todayISO()` on the server rolls over at the wrong hour and
   `freezeHistory` can freeze one cycle too many or too few.

4. **Paste `Code.gs`** over the default `myFunction` stub. Save.

5. **Create the tabs.** Select `setupSheet` in the function dropdown → Run.
   Grant the permission prompt. This creates both tabs with correct headers and,
   critically, the right **number formats** — see "Why formatting matters" below.

6. **Generate a token.** Select `generateToken` → Run → copy the value from the
   execution log.

7. **Store the token.** Project Settings → Script Properties → Add property:
   - Property: `API_TOKEN`
   - Value: *(the token from step 6)*

   It lives here and not in `Code.gs` because `Code.gs` is in git.

8. **Deploy.** Deploy → New deployment → type **Web app**:
   - Execute as: **Me**
   - Who has access: **Anyone**

   It must be **Anyone**, not "Anyone with a Google Account" — the latter forces an
   interactive login redirect that `fetch` cannot satisfy, and you'd get an HTML
   login page back instead of JSON.

9. **Copy the `/exec` URL.** This is your `API_URL`.

## Verify before writing any client code

Health check (no token needed) — paste the `/exec` URL into a browser:

```json
{"ok":true,"version":"1.0.0","serverTime":"..."}
```

Then the real thing:

```sh
curl -sS -L -X POST \
  -H 'Content-Type: text/plain;charset=utf-8' \
  -d '{"token":"YOUR_TOKEN","action":"getAll"}' \
  "https://script.google.com/macros/s/…/exec"
```

Expect `{"ok":true,"data":{"subscriptions":[],"payments":[],…}}`.

Check these three things specifically:

- A bad token returns `{"ok":false,"error":{"code":"UNAUTHORIZED",…}}`.
- `-L` matters: `/exec` 302-redirects to `script.googleusercontent.com`.
- **Add a subscription row by hand, then re-run `getAll`: `anchor_date` must come
  back as `"2026-07-31"`, not `"2026-07-30T19:00:00.000Z"`.** If you see a
  timestamp, the column isn't plain text — re-run `setupSheet`.

## Redeploying after a code change — the hour-loser

`/exec` serves the **last deployed version**, not the code you just saved. Edit
`Code.gs`, skip this, and the API is silently stale.

> Deploy → **Manage deployments** → pencil (Edit) → Version: **New version** → Deploy

Do **not** use "New deployment" — that mints a *new URL* and breaks the app.

## Why formatting matters

`setupSheet` sets these, but if you ever add columns by hand:

| Trap | Symptom |
|---|---|
| A date column formatted as a **date** | `getValues()` returns a `Date`; `JSON.stringify` emits UTC; every billing date shifts a day west of Greenwich |
| `buffer_pct` formatted as a **percent** | The cell returns `0.05` instead of `5`, silently dividing the buffer by 100 |
| An `id` column formatted as a **number** | UUIDs are fine, but a numeric-looking id gets coerced and stops matching |

## API shape

Every response is HTTP 200 — `ContentService` cannot set status codes, so check `ok`.

```jsonc
{"ok": true,  "data": {…}, "serverTime": "…"}
{"ok": false, "error": {"code": "UNAUTHORIZED|BUSY|NOT_FOUND|VALIDATION|INTERNAL", "message": "…"}}
```

| action | payload | effect |
|---|---|---|
| `getAll` | — | both tabs, plus `duplicatePayments` count |
| `upsertSubscription` | full row incl. client-generated `id` | insert or update by id |
| `updateSubscription` | `{id, patch}` | merge patch; freezes history if `expected_amount` changed |
| `removeSubscription` | `{id, on}` | `status='removed'`, `date_removed=on` |
| `setPaymentOverride` | `{subscription_id, cycle_date, status, actual_amount, note}` | upsert on the composite key |
| `clearPaymentOverride` | `{subscription_id, cycle_date}` | delete → reverts to assumed-paid |

Every action is idempotent (the client generates ids; overrides upsert on a
composite key), so a retry after a timeout is harmless.

## Security, honestly

The URL is public and unauthenticated at the Google layer — it has to be, or `fetch`
can't reach it. The `API_TOKEN` in the request body is the only gate.

**Never put the token in the client bundle.** GitHub Pages serves your JavaScript as
public source; anyone could read it and then read your subscriptions and amounts.
The app prompts for it once and keeps it in `localStorage`.

## Quotas

Free tier allows 90 minutes/day of script runtime. A single user making a few
hundred requests a day is nowhere near it.
