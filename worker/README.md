# TerraRun Garmin worker

Cloudflare Worker that links a user's Garmin account and receives their activities.

Flow: the app calls `POST /garmin/connect` with the Neon Auth JWT, the user approves on Garmin, Garmin redirects to `/garmin/callback`, and tokens are stored in `garmin_connections`. Garmin then pushes new activities to `/garmin/webhook`; the worker downloads the FIT file, converts it to GeoJSON and stores it in `external_activities`. The app imports pending rows through the normal route import.

## Prerequisites

1. Approval in the Garmin Connect Developer Program (Activity API) for a client id and secret. Endpoints in `src/index.js` follow Garmin's OAuth2 PKCE docs and should be re-checked against the approved program documentation.
2. Run `neon/migrations/20261116010000_external_activities.sql` in the Neon SQL Editor.
3. Before deploying a worker that saves heart rate, also apply
   `neon/migrations/20261129000000_garmin_heart_rate.sql`.
4. Apply `neon/migrations/20261129010000_garmin_privacy_policy.sql` before
   deploying the privacy acknowledgement worker and frontend.

Users acknowledge the privacy policy before connecting Garmin. Already-connected
users are prompted on their next session; until they acknowledge the policy,
heart-rate samples are not saved. For subsequent Garmin FIT deliveries,
the worker stores heart-rate samples and their timestamps in a server-only schema
linked to the external activity. The browser receives only the consent status,
not the samples. Disconnecting Garmin stops future collection but leaves saved
samples intact.
Existing activities are not backfilled: Garmin's file callback is single-use,
and historical backfill depends on the account's Garmin API access.
The webhook acknowledges delivery before processing, and does not persist the
downloaded FIT file for retry. A processing or database failure after download
can therefore lose both the route and samples; inspect worker logs for errors.

## Deploy

```
cd worker
npm install
npx wrangler secret put DATABASE_URL         # Neon owner connection string
npx wrangler secret put GARMIN_CLIENT_ID
npx wrangler secret put GARMIN_CLIENT_SECRET
npx wrangler secret put STATE_SECRET         # long random string
npx wrangler secret put WEBHOOK_SECRET       # long random string
npx wrangler deploy
```

Set `WORKER_URL` and `NEON_AUTH_JWKS_URL` (Neon Auth JWKS endpoint) in `wrangler.toml`.

In the Garmin developer portal set:
- Redirect URI: `<WORKER_URL>/garmin/callback`
- Activity file webhook: `<WORKER_URL>/garmin/webhook/<WEBHOOK_SECRET>`
- Deregistration webhook: `<WORKER_URL>/garmin/deregister/<WEBHOOK_SECRET>`

The secret is part of the path because the Garmin endpoint configuration tool strips query strings. A `?key=<WEBHOOK_SECRET>` query parameter is also accepted.

Finally add the GitHub Actions variable `VITE_GARMIN_WORKER_URL` (and `VITE_GARMIN_WORKER_URL` in `.env.local` for local dev) so the app shows "Connect Garmin" in the account menu.
