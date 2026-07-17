# Subscription Tracker

A single-user PWA for staying ahead of recurring subscription charges. It shows how
much to top up a mobile wallet, and by when, so a bill never fails for want of
balance. Built to install to an iPhone home screen and to work offline from cache.

- **Frontend:** React + Vite, deployed to GitHub Pages, installable as a PWA.
- **Backend:** a Google Apps Script web app (`apps-script/`) over a Google Sheet.
- **Cost:** free tier only — no paid APIs, hosting, or services.

## Architecture in one paragraph

The app is a static build on GitHub Pages that calls Apps Script as a JSON API.
Reads are cache-first (localStorage), so the app opens instantly and works offline;
writes need the network. The Sheet is the source of truth — the local cache is
disposable. Requests are POST with a `text/plain` content type and the token in the
body, because Apps Script cannot answer a CORS preflight. See the plan and
`apps-script/README.md` for the reasoning behind each of these.

## The occurrence engine

The core is `src/lib/` — pure, dependency-free, and where all the risk lives, since
it decides whether money shows up. It never touches `Date`: dates are `{y,m,d}`
tuples with integer arithmetic, so no timezone can shift a billing date.

Notable rules it enforces (all covered by tests):

- **Short months don't re-anchor.** A subscription anchored on the 31st bills
  Jan 31 → Feb 28 → **Mar 31**, not Mar 28 — each occurrence is computed from the
  original anchor, never by stepping from the previous one.
- **Drift is one-sided.** If a biller may charge early, the top-up deadline moves
  earlier while the calendar date stays put.
- **The buffer is a percentage.** `buffer_pct = 5` means +5%, not ×6.
- **History is priced at the time.** Raising a subscription's price freezes past
  cycles at the old amount rather than retroactively repricing them.

## Develop

```sh
npm install
npm test            # runs under TZ=Pacific/Kiritimati to catch UTC bugs
npm run test:tz     # runs the suite under five timezones
npm run dev
```

### Running the UI without a deployed backend

`mock/server.mjs` is a fixture that speaks the same contract as `Code.gs`:

```sh
node mock/server.mjs           # serves http://localhost:8788
npm run dev
# open the app, connect with URL http://localhost:8788 and token "test-token"
```

## Deploy

1. **Backend:** follow `apps-script/README.md` — create the sheet, paste `Code.gs`,
   run `setupSheet`, set the `API_TOKEN`, deploy the web app, copy the `/exec` URL.
2. **Frontend:**
   - Push this repo to GitHub. The Pages base path is `/subscription-tracker/`
     (set in `vite.config.js`) — it must match the repo name, or assets 404.
   - Repo → Settings → Pages → Source: **GitHub Actions**.
   - Repo → Settings → Secrets and variables → Actions → Variables: add
     `VITE_API_URL` = your `/exec` URL. (Optional — the app also lets you enter the
     URL at runtime.)
   - Push to `main`. The workflow runs the tests, builds, and deploys.
3. **Install on iPhone:** open the Pages URL in Safari → Share → Add to Home Screen.

The API **token** is never built into the site (the bundle is public source). The
app asks for it once and keeps it in `localStorage`.

## Scope

Built: data layer, occurrence engine, month calendar, subscription detail/edit/remove,
add form, per-cycle overrides, home top-up summary, and the quarterly/yearly "ambush"
marker.

Deliberately out: push/email notifications, multi-user, offline writes, pause/resume
(a subscription is either active or removed), and the fee-saved counter.
