# HWR App – 24/7 sync (Cloudflare Workers + D1, free tier)

Permanent sync endpoint for all devices, independent of a running PC. Same API as `proxy/server.js` › `/api/sync/*`.
Devices register with the HWR login (checked once against Moodle, the password is never stored) and get a token.
Free tier: 100 000 requests/day, 5 GB D1 – far more than a few devices need.

## Setup (once, ~5 min)
```powershell
cd sync-worker
npm install
npx wrangler login
npx wrangler d1 create hwr-app-sync
```
Put the printed `database_id` into `wrangler.toml`, then:
```powershell
npm run db:init
npm run deploy
```
Wrangler prints the URL, e.g. `https://hwr-app-sync.<name>.workers.dev`.

## Use it
- In every app: *Einstellungen › Geräte › Sync-Endpunkt* = that URL › „Geräte-Sync aktivieren“.
- Or as default for all builds: GitHub repo variable `HWR_APP_SYNC_URL` = that URL (builds pick it up as `VITE_SYNC_URL`).

Local test: `npm run dev` (local D1, http://localhost:8787).
