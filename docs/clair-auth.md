# License broker

## Purpose

Let an install use someone else's approved Amazon apps without holding the app
secrets. Clair runs one at `https://api.tryclair.com` for Sellerinfra license
holders. This page describes the interface, so you can run your own broker or
skip one entirely.

## Why

Amazon consent and the hourly token refresh both need the app's client secret.
A broker keeps that secret. Everything else, including the refresh tokens, stays
in the install's own D1 database. The broker stores nothing about an install
except the hash of its license key.

You do not need a broker if you have your own Amazon Ads and SP-API apps: set
`LWA_CLIENT_ID` and `LWA_CLIENT_SECRET` and the engine refreshes tokens itself.
See "Option B" under "Install it for your business" in the [README](../README.md#install-it-for-your-business).

## Architecture

The engine side is `src/auth/clair.ts` (token exchange) and `src/ui/connect.ts`
(consent from the setup page). Every route below sits under
`/api/v1/sellerinfra` on the broker's origin and needs
`Authorization: Bearer <license key>`. A license key matches `si_` followed by
43 URL-safe base64 characters.

| Route                        | Body or result                                                                                              |
| ---------------------------- | ----------------------------------------------------------------------------------------------------------- |
| `POST /connect`              | Body `{ provider, country }`, provider `ads`, `seller` or `vendor`. Returns `201 { sessionId, url }`.       |
| `GET /connect/{sessionId}`   | `{ status: "pending" \| "denied" \| "done", provider, country, refreshToken, sellingPartnerId, profiles }`. |
| `POST /access-token`         | Body `{ provider, refreshToken }`. Returns `{ token, clientId, expiresIn }`. Stores nothing.                |
| `GET /callback` (no license) | Amazon's return URL. Shows a plain "connected" page.                                                        |

`profiles` is a list of `{ profileId, name, countryCode, currencyCode }` for
Amazon Ads. `/connect/{sessionId}` hands a finished consent over once, then
deletes it; answer `404` or `410` after that.

Status codes the engine understands:

- `401`: the license is not active. Jobs pause and retry hourly.
- `{ code: "needs_reauth" }` on `/access-token`: Amazon wants a new consent.
- Any other error: the engine retries later.

## Flow

1. Register the broker's `/callback` URL as an allowed return URL on your Amazon
   Ads and SP-API apps.
2. Keep the Amazon client ids and secrets, and the SP-API application id, in
   the broker's secret store. Seal each consent result while it waits to be
   picked up.
3. Issue each install a license key. Store only its hash. Revoking it stops that
   install's token exchanges within the hour.
4. Point an install at your broker with
   `npm run deploy -- --clair-api-url https://your-broker.example.com`.

## What success looks like

Someone runs `bash scripts/deploy.sh`, enters the license key, approves Amazon
in the browser, and never sees an app secret. Revoking the key stops their sync.
