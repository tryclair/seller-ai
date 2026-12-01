---
id: '0001'
title: 'Portable engine, one-click Cloudflare deploy, and Docker Compose'
date: 2026-11-30
status: built (phases 1-6); phase 7 open
---

# Portable engine, one-click Cloudflare deploy, and Docker Compose

## Status (2026-12-01)

Phases 1 to 6 are built on `feat/portable-engine`. Not yet checked: the button
on a real Cloudflare account (that it creates the Workflow, cron and assets;
that the build token can list and set secrets; that Workers Builds sets
`WORKERS_CI=1` and installs dev dependencies), and the Docker image on a fresh
server. Where the build differs from the plan below:

- `step.sleep` on Node never throws into the run. It parks the run and its
  promise never settles, as on Workflows. A thrown "suspend" error was caught
  by `runReport`'s own error handling and recorded the run as failed; the Node
  end-to-end test caught this.
- The Node-only tables live in `src/platform/node/schema.ts`, so the bundle
  needs no file loader. `platform_runs` also has `lease_owner`.
- `control_settings` has a `hint` column (last 4 characters), like
  `control_integrations`.
- User SQL on Node runs in a worker thread only for file databases; the
  in-memory test database runs it in-process.
- `test/integration/*` runs on Node by aliasing `cloudflare:test` to
  `test/node/cloudflare-test.ts`, a migrated SQLite database per file.
- `runReport` lives in `src/workflows/run-report.ts`, so the Node host never
  imports `cloudflare:workers` from its own code.
- `brokerAccessToken` reads saved settings itself, because report runs get
  the bare `Env`.
- `wrangler.jsonc` declares one KV namespace, `OAUTH_KV`. The Deploy button
  names every KV namespace after the project, so a second one clashed on the
  first real test. Amazon access tokens share it (`access:` keys);
  `src/platform/cloudflare.ts` points `TOKENS` at it when no `TOKENS`
  namespace is bound. `scripts/deploy.ts` installs keep their own `TOKENS`.

## Purpose

- Make the engine portable first. Domain code stops depending on Cloudflare
  types, so the same code can run on more than one host.
- Add a "Deploy to Cloudflare" button. A user clicks it, fills in one form, and
  gets a working install with no terminal.
- Add a Docker Compose install. A user runs `docker compose up` on any server
  and gets the same engine.
- Give all three install paths (button, command line, Docker) one shared first
  run: keys are made for the user, and the owner signs in with a password.

## Why

- Today the only install path is `bash scripts/deploy.sh`. It needs Node, a
  terminal and a local install folder. Most sellers will not get past that.
- Today the engine only runs on Cloudflare. Some people will not adopt an
  open-source tool that is tied to one cloud.
- The setup page can only be opened with a one-time link. The installer or an AI
  assistant has to make that link. A one-click install has neither, so it needs
  another way in.
- The license key is a Worker secret set by the installer. A one-click install
  needs a way to add it after deploy.

## Architecture

### What exists today

- `src/types.ts` `Env` holds Cloudflare bindings: `DB: D1Database`,
  `RAW: R2Bucket`, `ASSETS: Fetcher`, `TOKENS: KVNamespace`,
  `OAUTH_KV: KVNamespace`, `REPORT_RUN: Workflow<{ runId: string }>`. Its
  secrets are `ADMIN_API_KEY`, `TOKEN_ENC_KEY`, `MCP_ACCESS_KEY`, the optional
  `LWA_CLIENT_ID` and `LWA_CLIENT_SECRET`, and the optional `CLAIR_API_URL` and
  `SELLERINFRA_LICENSE`.
- `src/db/client.ts` wraps D1 (`one`, `all`, `run`, `batch`, `fence`, `stmt`,
  `named`). Only one direct `prepare` call exists outside it.
- R2 is used in `src/load/archive.ts`, `src/load/chunks.ts`,
  `src/load/stage.ts`, `src/memory.ts`, `src/changes/audit.ts`,
  `src/ui/views.ts`, `src/api/http.ts`, `src/workflows/service.ts` and
  `src/workflows/report-run.ts`. The calls are `get`, `put`, `head`, `list`
  (once) and `createMultipartUpload` (once).
- KV is used in `src/auth/tokens.ts` and `src/auth/oauth.ts`: `get`, `put` with
  `expirationTtl`, and `delete`.
- `src/workflows/report-run.ts` `ReportRun` extends `WorkflowEntrypoint`. It
  uses `step.do` (with `retries` and `timeout`) and `step.sleep` only.
- `src/control/dispatch.ts` and `src/control/reconcile.ts` call
  `REPORT_RUN.create` and `REPORT_RUN.get(id).status()`.
- `src/index.ts` exports `fetch` and `scheduled`. `wrangler.jsonc` runs the cron
  every minute and serves `ui/` as static assets.
- `src/ui/auth.ts` signs the owner in with a one-time link from
  `signInLink`, made with the admin key. Sessions are rows in
  `control_ui_tokens`.
- `src/integrations/index.ts` already stores outside service keys encrypted in
  `control_integrations` and merges them into `Env` with `withIntegrations`.
- `scripts/deploy.ts` and `scripts/lib/deploy.ts` make the three keys, write
  them to the install folder's `secrets.json`, create the D1 database, R2 bucket
  and KV namespaces, apply migrations and deploy.
- `@cloudflare/workers-oauth-provider` imports `WorkerEntrypoint` from
  `cloudflare:workers`. `src/auth/oauth.ts` reads the client IP from
  `cf-connecting-ip`.
- The SQL is SQLite (`json_each`, `strftime`, `INSERT OR REPLACE`,
  `ON CONFLICT`, `RETURNING`).

### Facts about the Deploy to Cloudflare button

From Cloudflare's docs, read on 2026-11-30:

- The button URL is
  `https://deploy.workers.cloudflare.com/?url=<public repo URL>`. The repo must
  be public, on github.com or gitlab.com.
- Cloudflare clones the repo into the user's GitHub or GitLab account and sets
  up Workers Builds, so later pushes to that copy redeploy.
- It provisions KV, D1, R2 and Durable Objects from `wrangler.jsonc`, and
  replaces the IDs. The docs do not mention Workflows, cron triggers or static
  assets. `wrangler deploy` creates those itself, but we must test it.
- Secrets come from `.dev.vars.example` or `.env.example`. The form asks the
  user for each one. The docs do not say values can be generated.
- The `deploy` script in `package.json` becomes the deploy command. That is
  where migrations go.
- Binding descriptions shown on the form come from `package.json` under
  `cloudflare.bindings.<NAME>.description`.
- The Worker name on the form must match `name` in `wrangler.jsonc`.

### What changes

**Track 1: a portable core (no behaviour change)**

- `src/platform/types.ts` defines small interfaces: `SqlDatabase`,
  `BlobStore`, `KeyValue`, `RunQueue` and `Steps`. Each holds only the calls the
  code makes today. `Env` uses them. Cloudflare's bindings already fit, so the
  Cloudflare build does not change.
- The body of `ReportRun.run` moves to `runReport(env, runId, step)`. The
  Cloudflare class calls it with Cloudflare's `step`. The Node runner calls it
  with its own.
- `clientIp(request, env)` replaces the direct `cf-connecting-ip` read.

**Track 2: a first run that needs no installer**

- **Owner password.** A new optional secret, `OWNER_PASSWORD`. The setup page
  gets a password sign-in at `/ui/signin` that opens the same 30-day session as a
  one-time link. It is rate-limited with the existing `apiPermit`. The one-time
  link keeps working.
- **Settings on the setup page.** A new Settings view stores the license key
  (and the broker address) encrypted in a new `control_settings` table, in the
  same way `control_integrations` stores outside service keys.
  `withSettings(env)` merges them into `Env`. A secret set at install still
  works, and a key saved on the page wins, as Keepa works today.
- **Connect your AI app panel.** The Settings view shows the MCP address and
  access key, with copy buttons and the per-app steps from the README.
- **Not ready yet.** If `TOKEN_ENC_KEY`, `ADMIN_API_KEY` or `MCP_ACCESS_KEY` is
  missing, the engine answers every request with a plain "setup is not finished"
  page, and the cron does nothing. It never starts work with a missing key.

**Track 3: one-click Cloudflare deploy**

- `npm run deploy` stays the one deploy command. When it runs inside Workers
  Builds, it switches to a CI path in `scripts/lib/ci-deploy.ts`. Everywhere
  else it does what it does today, so `scripts/deploy.sh`, `AGENTS.md` and
  existing habits keep working. The CI path runs where `wrangler` is already
  signed in:
  1. Apply D1 migrations with `wrangler d1 migrations apply DB --remote`.
  2. Run `wrangler deploy`.
  3. Read `wrangler secret list`. For each of `TOKEN_ENC_KEY`, `ADMIN_API_KEY`
     and `MCP_ACCESS_KEY` that is missing, make a random value and set it with
     `wrangler secret bulk`. It never prints a value, and it never replaces a
     secret that exists.
- `.dev.vars.example` lists only what the user fills in: `OWNER_PASSWORD`
  (required) and, as comments, the optional license and own-app keys. The three
  generated keys are not in it, so the form does not ask for them.
- `package.json` gets `cloudflare.bindings` descriptions for `DB`, `RAW`,
  `TOKENS`, `OAUTH_KV` and `OWNER_PASSWORD`.
- The README's install section starts with the button:
  `[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/tryclair/seller-ai)`.
- `bash scripts/deploy.sh` stays for people who prefer the command line, and
  for local installs with an install folder.

**Track 4: Node host and Docker Compose**

- `src/platform/node/` holds the Node versions:
  - `sql.ts`: `SqlDatabase` on `node:sqlite`. `batch` runs in
    `BEGIN IMMEDIATE ... COMMIT`.
  - `blobs.ts`: `BlobStore` on a local folder.
  - `kv.ts`: `KeyValue` on a `platform_kv` table with an expiry time.
  - `migrate.ts`: applies `migrations/*.sql` in order and records them in
    `d1_migrations`, the same table Wrangler uses.
  - `runner.ts`: a durable runner that replaces Workflows.
  - `assets.ts`: serves the built `ui/` folder.
  - `workers-shim.ts`: an empty `WorkerEntrypoint`, used in the Node bundle
    instead of `cloudflare:workers`.
- `src/node.ts` builds `Env`, runs migrations, serves the existing `fetch`,
  calls `scheduled` every minute and runs the runner loop.
- `Dockerfile` and `docker-compose.yml`. On first start the container makes the
  three keys into `/data/secrets.env` if they are missing. `OWNER_PASSWORD`
  comes from the user's `.env` next to the compose file.

### Key decisions and tradeoffs

- **Portable core before new hosts.** Track 1 changes no behaviour and makes
  tracks 3 and 4 smaller. It ships first.
- **One-click before Docker.** The button reuses the Cloudflare host we already
  run. It reaches the most users for the least new code.
- **Keys are made by the deploy step, not by the engine.** The engine never
  writes its own encryption key next to the data it protects. On Cloudflare the
  key is a Worker secret. On Docker it is a file outside the database.
- **The owner picks a password on the form.** It is the only value a
  non-technical user has to invent. Everything else is made for them or added
  later on the setup page.
- **Stay on SQLite for Docker.** The SQL is SQLite. `node:sqlite` is built into
  Node 22.13 and later.
- **Own runner instead of Temporal, Inngest or Redis.** Only `do` and `sleep`
  are used. No extra service to run.

### Out of scope

- Postgres or any database other than SQLite.
- More than one Node process per database.
- Moving data between a Cloudflare install and a Docker install.
- A built-in public URL for Docker installs. The docs point to Cloudflare
  Tunnel, Tailscale and Caddy.
- One-click deploy buttons for other clouds (Railway, Render, Fly). They can
  come later on top of the Docker image.
- Changing what `scripts/deploy.ts` does today, except reading the new settings.

## Flow

### One-click Cloudflare install

1. The user turns on Workers Paid and R2 in Cloudflare. The README says to do
   this first.
2. The user clicks the button. Cloudflare asks them to sign in to GitHub and
   Cloudflare.
3. The form shows the Worker name, the D1, R2 and KV resources to create, and
   one field: `OWNER_PASSWORD`. The user types a password and clicks Deploy.
4. Cloudflare copies the repo into their GitHub account, creates the resources
   and starts a build.
5. The build runs `npm ci`, then `npm run deploy`. Inside Workers Builds that
   takes the CI path: it applies migrations, deploys, and sets any missing keys.
6. The user opens the Worker URL. The setup page asks for the owner password.
7. They sign in. The page asks for a license key, or explains the own-app path.
   They save it.
8. They click Connect Amazon, approve on Amazon's site and pick accounts.
9. The Settings view shows the MCP address and key. They add it to Claude.
10. The cron starts the first jobs within a minute.

### Updates for a one-click install

1. The user's copy of the repo does not change by itself. They click GitHub's
   "Sync fork" (or merge from upstream).
2. The push starts a new build. The CI path applies new migrations and
   deploys. Existing keys are left alone.

### Docker Compose install

1. The user clones the repo, copies `.env.example` to `.env`, and sets
   `OWNER_PASSWORD`.
2. `docker compose up -d` starts one container with a `/data` volume.
3. On first start the container makes `/data/secrets.env` with the three keys,
   then runs migrations, then starts the HTTP server, the minute timer and the
   runner.
4. The user opens `http://<server>:8787` and signs in with the owner password.
   From there it is steps 7 to 10 above.

### A report run on Docker

1. The minute timer calls `scheduled(env)`. `dispatch` claims a job and calls
   `env.REPORT_RUN.create({ id, params })`, which adds a `platform_runs` row.
2. The runner loop takes a lease on the oldest due row and calls
   `runReport(env, runId, step)`.
3. `step.do` returns a saved result if the step already finished. Otherwise it
   runs the step with its timeout and retries, then saves the result.
4. `step.sleep` saves the wake-up time, marks the run `sleeping` and stops. The
   loop picks the run up again after that time and replays it from the top.
   Finished steps return their saved results.
5. When `runReport` returns, the run is `complete`. When it throws, it is
   `errored`. `reconcile` reads the same status names as on Workflows.

### Errors

1. **Workers Paid or R2 is off during a one-click deploy.** The build fails.
   The README's troubleshooting table says which one to turn on. The user
   retries the build from the Cloudflare dashboard.
2. **A key is missing after deploy.** The engine shows "setup is not finished"
   and does no work. Re-running the build fixes it.
3. **The owner password is wrong.** The page says so. After repeated tries it
   asks the user to wait, through `apiPermit`.
4. **No owner password was set.** Password sign-in is off. The one-time link
   still works.
5. **The Docker process dies during a step.** The step had no saved result, so it
   runs again after the lease ends. Domain code is already safe to repeat:
   claims, fences and stage-then-publish.
6. **The Docker process dies after a step saved.** The saved result is reused.
   The step does not run again.
7. **A migration fails on Docker.** The container exits with the migration name.
   Each migration runs in its own transaction, so the data is unchanged.

## Data model

New table in `migrations/0016_settings.sql`. (`0015_lean_staging_rows.sql` is
in progress on another branch. Use the next free number when this lands.)

`control_settings`

- `name` TEXT, not null, primary key. `license` or `broker_url`.
- `value_enc` TEXT, not null. Encrypted with `TOKEN_ENC_KEY`, as in
  `control_integrations`.
- `updated_at` TEXT, not null.

Node-only tables, in `src/platform/node/schema.sql`, never in `migrations/`:

`platform_runs`

- `id` TEXT, primary key. The run id from `dispatch`.
- `params` TEXT, not null. JSON.
- `status` TEXT, not null. `queued`, `running`, `sleeping`, `complete` or
  `errored`.
- `wake_at` TEXT, nullable. When a sleeping run is due.
- `lease_until` TEXT, nullable. The runner owns the run until then.
- `output` TEXT, nullable. JSON from `runReport`.
- `error` TEXT, nullable. Safe message only.
- `created_at`, `updated_at` TEXT, not null.
- Index on `(status, wake_at)`.

`platform_steps`

- `run_id` TEXT, not null.
- `name` TEXT, not null.
- `result` TEXT, nullable. JSON from `step.do`.
- `wake_at` TEXT, nullable. Set for sleeps.
- `attempts` INTEGER, not null, default 0.
- Primary key `(run_id, name)`.

`platform_kv`

- `ns` TEXT, not null. `TOKENS` or `OAUTH_KV`.
- `key` TEXT, not null.
- `value` TEXT, not null.
- `expires_at` TEXT, nullable.
- Primary key `(ns, key)`.

Raw files on Docker live under `/data/raw/<key>`, with the same keys as R2.

## Plan of Action

### Phase 1: portable core

Goal: domain code depends on our interfaces, not Cloudflare types. Nothing
behaves differently.

- [ ] Add `src/platform/types.ts` with `SqlDatabase`, `SqlStatement`,
      `BlobStore`, `BlobObject`, `MultipartUpload`, `KeyValue`, `RunQueue`,
      `RunHandle` and `Steps`. Include only methods and fields the code uses
      today. Find them with a grep and list them in a comment.
- [ ] Change `Env` in `src/types.ts` and `DB` in `src/db/client.ts` to the new
      types. Replace `D1PreparedStatement` and `R2UploadedPart` uses. Add no
      casts in domain code.
- [ ] Move the body of `ReportRun.run` to
      `export async function runReport(env, runId, step)`. Keep every step name
      exactly the same, so runs in flight on live installs still replay.
- [ ] Add `clientIp(request, env)` to `src/util.ts` and use it in
      `src/auth/oauth.ts`.
- [ ] Tests: `npm run check` passes with no test changes.
- [ ] Tests: `test/unit/platform-types.test.ts` checks at compile time that
      `D1Database`, `R2Bucket`, `KVNamespace` and `Workflow` fit our
      interfaces, so a call outside them fails the build.

### Phase 2: first run without an installer

Goal: someone with only the Worker URL and a password can finish setup.

- [ ] `migrations/0016_settings.sql` adds `control_settings`.
- [ ] `src/settings.ts`: `saveSetting(env, name, value)` encrypts and upserts.
      `withSettings(env)` returns `Env` with `SELLERINFRA_LICENSE` and
      `CLAIR_API_URL` filled from the table when it has them, else from
      secrets. Call it next to `withIntegrations` in `src/index.ts` and in
      `scheduled`. Check the license format (`si_` and 43 characters) before
      saving.
- [ ] Owner password sign-in in `src/ui/auth.ts` and `src/ui/routes.ts`:
      `POST /ui/signin` with `{ password }`. Compare with `equalSecret`. Limit
      tries with `apiPermit` keyed on `clientIp`. On success, set the same
      session cookie as `redeemLink`. If `OWNER_PASSWORD` is not set, answer 404.
- [ ] Settings view in `web/`: the license field (show only the last 4
      characters once saved), the broker address, and the "Connect your AI app"
      panel with the MCP address, the key behind a "show" button, and per-app
      steps.
- [ ] "Setup is not finished" guard in `src/index.ts`: if a required key is
      missing, `fetch` returns a plain page with a 503 and `scheduled` returns at
      once. Log one line with the names of the missing keys, never values.
- [ ] Tests: `test/workers/settings.test.ts`. Cases: a saved license reaches
      `brokerAccessToken`; a page key wins over a secret; a bad license format
      is refused; the stored value is encrypted (the raw row does not contain
      the key).
- [ ] Tests: `test/workers/ui.test.ts`. Cases: right password opens a session;
      wrong password fails; the sixth quick try is told to wait; no
      `OWNER_PASSWORD` gives 404; the one-time link still works.
- [ ] Tests: `test/workers/runtime.test.ts`. Case: with `TOKEN_ENC_KEY` unset,
      `fetch` returns 503 and `scheduled` claims no job.

### Phase 3: one-click Cloudflare deploy

Goal: button to synced data with no terminal.

- [ ] `scripts/lib/ci-deploy.ts` with the three steps in Track 3. Write the
      secrets to a temp file with mode 0600 for `wrangler secret bulk`, and
      delete it in a `finally`. Exit non-zero with a plain message if
      migrations or deploy fail.
- [ ] In `scripts/deploy.ts` `runCLI`, take the CI path when the build
      environment says it is Workers Builds. Find the exact variable Workers
      Builds sets (for example `WORKERS_CI`) and test for it, not for `CI`
      alone, so other CI systems keep today's behaviour. `npm run deploy`,
      `bash scripts/deploy.sh` and `AGENTS.md` stay as they are.
- [ ] Confirm `npm ci` in Workers Builds installs dev dependencies, since
      `npm run deploy` uses `tsx`. If it does not, move `tsx` to
      `dependencies`.
- [ ] `.dev.vars.example`: `OWNER_PASSWORD` with a comment, and the optional
      license and LWA keys commented out. Make sure local `npm run dev` still
      works from a copy of it.
- [ ] `package.json` `cloudflare.bindings` descriptions in plain words.
- [ ] Check in a real Cloudflare account that the button creates the Workflow,
      the cron trigger and the static assets, not only D1, R2 and KV. Record
      what happened in `docs/validation.md`. If one is missing, add a step to
      the CI path that creates it.
- [ ] Check that the Workers Builds token can list and set Worker secrets
      (`wrangler secret list`, `wrangler secret bulk`). If it is not, switch to the fallback in
      "Decisions made" before shipping.
- [ ] README: the button first in "Install it for your business", with
      "turn on Workers Paid and R2 first", then the command-line install, then
      Docker. Add rows to the troubleshooting table for a failed build and a
      missing password.
- [ ] Tests: `test/unit/ci-deploy.test.ts` with a fake `wrangler`. Cases: the
      CI path runs only when the Workers Builds variable is set; first
      deploy sets all three keys; a second deploy sets none; one missing key
      sets only that one; a failed migration stops before deploy; no key value
      appears in stdout or stderr; the temp file is gone after success and
      after failure.
- [ ] Manual test: click the button on a fresh Cloudflare account with Workers
      Paid and R2 on. Sign in, add a license, connect a real Amazon account,
      see the first report land. Then push a change to the copied repo and check
      the redeploy keeps the keys.

### Phase 4: Node storage

Goal: SQL, blobs, KV and migrations work on Node and pass contract tests.

- [ ] `src/platform/node/sql.ts`: `all`, `first` and `run` return D1's shapes.
      `batch` runs in one `BEGIN IMMEDIATE` transaction and rolls back on any
      error, keeping SQLite's error text so `stale_claim` still maps. Open with
      WAL, `busy_timeout=5000` and `foreign_keys=ON`.
- [ ] User SQL on Node (`POST /api/query`, MCP `query`). D1 stops a query
      after 30 seconds; `node:sqlite` has no such limit, and a slow query would
      block the one process, runner included. Run `executeQuery` statements in a
      worker thread on a second, read-only connection (`readOnly: true`), and
      end the thread after 30 seconds with the same `query_timeout` error.
- [ ] Add `platform_` to `PRIVATE_TABLE` in `src/query/executor.ts`, so the
      Node-only tables (which hold tokens and run state) can never be read
      through user SQL. Do this in phase 1, so both hosts share the rule.
- [ ] Include `raw({ columnNames: true })` in `SqlStatement`. `executeQuery`
      uses it.
- [ ] `src/platform/node/blobs.ts`: `get`, `put` (string, buffer, stream),
      `head`, `list` with prefix and cursor, and multipart upload. Write to a
      temp file, then rename. Reject keys with `..` or a leading `/`.
- [ ] `src/platform/node/kv.ts`: expiry on read, cleanup on the minute timer.
- [ ] `src/platform/node/migrate.ts`: apply new files from `migrations/` in
      name order, one transaction each, recorded in `d1_migrations`.
- [ ] Tests: `test/node/sql.test.ts`. Cases: result shapes; `undefined` binds
      become null; batch commits; a failed fence rolls back and maps to
      `stale_claim`; `json_each` and `RETURNING` work; a second writer waits.
- [ ] Tests: `test/node/query.test.ts`. Cases: a 40-second query fails with
      `query_timeout` while the runner keeps working; a write through the
      read-only connection fails; `platform_kv` and `platform_steps` are refused
      with `read_denied`; results match the Cloudflare host for the same data.
- [ ] Tests: `test/node/blobs.test.ts`. Cases: round trips for each body type;
      missing key gives null; `list` across 2,500 keys; a 3-part upload matches
      a single put byte for byte; `abort` leaves no file; `../` is refused; a
      crash before rename leaves nothing visible.
- [ ] Tests: `test/node/kv.test.ts` (expiry with a fake clock, delete) and
      `test/node/migrate.test.ts` (fresh, repeat, broken migration).

### Phase 5: runner and Node server

Goal: a full report run works on Node, through a crash and a sleep.

- [ ] `src/platform/node/runner.ts`: `create`, `get(id).status()` and `loop()`,
      as in the Flow section. Support `retries.limit`, `retries.delay`,
      `retries.backoff` and `timeout` with Workflows' duration strings. Run at
      most `MAX_ACTIVE_RUNS` at once. Report Workflows' status names.
- [ ] `src/platform/node/assets.ts`, `workers-shim.ts`, and an esbuild alias
      for `cloudflare:workers` in the Node bundle only.
- [ ] `src/node.ts`: build `Env`, migrate, serve, timer, runner. On SIGTERM,
      stop taking runs, wait up to 30 seconds, exit.
- [ ] `npm run build:node` (esbuild to `dist/node.js`) and `npm start`.
- [ ] Tests: `test/node/runner.test.ts`. Cases: saved steps don't rerun;
      retries and backoff; timeout counts as a failure; sleep then resume;
      expired lease is picked up; two loops never share a run; duplicate
      `create` fails; status names match Workflows.
- [ ] Tests: `vitest.node.config.ts` and `test/env.ts`, so `test/integration/*`
      runs on both hosts with the same files. `engine`, `control`, `marts`,
      `memory`, `refresh` and `clair` pass on both.
- [ ] Tests: `test/node/e2e.test.ts` starts the server with Amazon fixtures,
      adds an account, kills and restarts mid-run, then reads the result
      through `/api/query` and MCP.

### Phase 6: Docker Compose

Goal: `git clone` to synced data with Docker.

- [ ] `Dockerfile`: Node 22 slim, non-root user, `/data` volume, health check on
      a new `GET /api/health` that runs `SELECT 1`.
- [ ] Entrypoint: make `/data/secrets.env` with mode 0600 if missing, then start.
      Never print key values.
- [ ] `docker-compose.yml`: one service, one volume, port 8787, `env_file`.
- [ ] `docs/self-host.md`: install, backups, updates (`git pull`,
      `docker compose up -d --build`), and public URL options. Link it from the
      README.
- [ ] CI: a job that runs the Node tests, builds the image and checks the
      health endpoint.
- [ ] Tests: the CI job above, plus one manual run on a fresh VPS with a real
      Amazon account, recorded in `docs/validation.md`.

### Phase 7 (optional): S3 and remote SQLite

- [ ] `BlobStore` on any S3 API with signed `fetch`, chosen by
      `BLOB_URL=s3://bucket/prefix`. Tests against MinIO in CI.
- [ ] Remote SQLite through libSQL, chosen by `DATABASE_URL=libsql://...`.
      Prove `batch` is atomic there before shipping.

## Code drafts

`src/platform/types.ts`

```ts
export interface SqlStatement {
  bind(...values: unknown[]): SqlStatement;
  all<T>(): Promise<{ results: T[] }>;
  first<T>(): Promise<T | null>;
  run(): Promise<{ meta: { changes: number } }>;
}
export interface SqlDatabase {
  prepare(sql: string): SqlStatement;
  batch<T>(statements: SqlStatement[]): Promise<{ results: T[] }[]>;
}
export interface KeyValue {
  get(key: string): Promise<string | null>;
  put(key: string, value: string, opts?: { expirationTtl?: number }): Promise<void>;
  delete(key: string): Promise<void>;
}
export interface Steps {
  do<T>(name: string, opts: StepOptions, fn: () => Promise<T>): Promise<T>;
  sleep(name: string, duration: string): Promise<void>;
}
export interface RunQueue {
  create(opts: { id: string; params: { runId: string } }): Promise<unknown>;
  get(id: string): Promise<{ status(): Promise<{ status: RunStatus }> }>;
}
```

`src/workflows/report-run.ts`

```ts
export async function runReport(env: Env, runId: string, step: Steps) {
  // Today's body of ReportRun.run, with this.env -> env and
  // event.payload.runId -> runId. Step names stay the same.
}
export class ReportRun extends WorkflowEntrypoint<Env, { runId: string }> {
  run(event: WorkflowEvent<{ runId: string }>, step: WorkflowStep) {
    return runReport(this.env, event.payload.runId, step);
  }
}
```

`scripts/lib/ci-deploy.ts`

```ts
import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { writeFileSync, rmSync, mkdtempSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';

const wrangler = (...args) =>
  execFileSync('npx', ['wrangler', ...args], {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'inherit'],
  });

wrangler('d1', 'migrations', 'apply', 'DB', '--remote');
wrangler('deploy');

const existing = new Set(
  JSON.parse(wrangler('secret', 'list', '--format', 'json')).map((s) => s.name),
);
const make = {
  TOKEN_ENC_KEY: () => randomBytes(32).toString('base64'),
  ADMIN_API_KEY: () => randomBytes(32).toString('hex'),
  MCP_ACCESS_KEY: () => randomBytes(32).toString('hex'),
};
const missing = Object.fromEntries(
  Object.entries(make)
    .filter(([name]) => !existing.has(name))
    .map(([name, fn]) => [name, fn()]),
);
if (Object.keys(missing).length) {
  const dir = mkdtempSync(join(tmpdir(), 'keys-'));
  const file = join(dir, 'secrets.json');
  try {
    writeFileSync(file, JSON.stringify(missing), { mode: 0o600 });
    wrangler('secret', 'bulk', file);
    console.log('Set new keys: ' + Object.keys(missing).join(', '));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
```

`src/settings.ts`

```ts
export async function withSettings(env: Env): Promise<Env> {
  const rows = await all<{ name: string; value_enc: string }>(
    env.DB,
    'SELECT name, value_enc FROM control_settings',
  );
  const saved = Object.fromEntries(
    await Promise.all(
      rows.map(async (r) => [r.name, await decrypt(r.value_enc, env.TOKEN_ENC_KEY)]),
    ),
  );
  return {
    ...env,
    SELLERINFRA_LICENSE: saved.license ?? env.SELLERINFRA_LICENSE,
    CLAIR_API_URL:
      saved.broker_url ?? env.CLAIR_API_URL ?? (saved.license ? DEFAULT_BROKER : undefined),
  };
}
```

`src/ui/auth.ts`

```ts
export async function signInWithPassword(env: Env, request: Request, password: string) {
  if (!env.OWNER_PASSWORD) throw new AppError('not_found', 'Not found.', 404);
  const wait = await apiPermit(env.DB, 'owner-password', clientIp(request, env), 3000);
  if (wait) throw new AppError('login_wait', 'Wait a few seconds and try again.', 429);
  if (!(await equalSecret(password, env.OWNER_PASSWORD)))
    throw new AppError('wrong_password', 'That password is not right.', 401);
  return createSession(env); // the same session redeemLink creates
}
```

`src/platform/node/runner.ts`

```ts
class Suspend extends Error {}
function stepsFor(db: SqlDatabase, runId: string): Steps {
  return {
    async do(name, opts, fn) {
      const saved = await one<{ result: string }>(
        db,
        'SELECT result FROM platform_steps WHERE run_id=? AND name=? AND result IS NOT NULL',
        [runId, name],
      );
      if (saved) return JSON.parse(saved.result);
      for (let attempt = 0; ; attempt++) {
        try {
          const value = await withTimeout(fn(), opts.timeout);
          await run(
            db,
            'INSERT OR REPLACE INTO platform_steps(run_id,name,result,attempts) VALUES(?,?,?,?)',
            [runId, name, JSON.stringify(value), attempt + 1],
          );
          return value;
        } catch (error) {
          if (attempt >= (opts.retries?.limit ?? 0)) throw error;
          await delay(backoff(opts.retries!, attempt));
        }
      }
    },
    async sleep(name, duration) {
      const row = await one<{ wake_at: string }>(
        db,
        'SELECT wake_at FROM platform_steps WHERE run_id=? AND name=?',
        [runId, name],
      );
      if (row && row.wake_at <= now()) return;
      const wakeAt = row?.wake_at ?? new Date(Date.now() + ms(duration)).toISOString();
      await batch(db, [
        stmt(db, 'INSERT OR IGNORE INTO platform_steps(run_id,name,wake_at) VALUES(?,?,?)', [
          runId,
          name,
          wakeAt,
        ]),
        stmt(
          db,
          "UPDATE platform_runs SET status='sleeping', wake_at=?, lease_until=NULL WHERE id=?",
          [wakeAt, runId],
        ),
      ]);
      throw new Suspend();
    },
  };
}
```

`docker-compose.yml`

```yaml
services:
  seller-ai:
    build: .
    restart: unless-stopped
    ports: ['8787:8787']
    env_file: .env
    volumes: ['seller-ai-data:/data']
volumes:
  seller-ai-data:
```

## Decisions made

| Question                                      | Options                                                       | Decision                                       | Why                                                                                                |
| --------------------------------------------- | ------------------------------------------------------------- | ---------------------------------------------- | -------------------------------------------------------------------------------------------------- |
| What ships first                              | Docker, one-click, portable core                              | Portable core, then one-click, then Docker     | Core is safe and makes both hosts smaller. One-click reuses today's host.                          |
| How a one-click user gets in                  | Claim code, first visitor wins, owner password                | Owner password on the deploy form              | One value to type. No race for an unclaimed install. Nothing secret in build logs.                 |
| Who makes the three keys                      | User on the form, the engine at first boot, the deploy script | The deploy script's CI path                    | Users can't invent strong keys. The engine shouldn't store its encryption key in its own database. |
| How the button finds the deploy command       | New `deploy` script, CI detection in today's script           | Detect Workers Builds inside `npm run deploy`  | One command everywhere. `deploy.sh`, `AGENTS.md` and the docs stay right.                          |
| Fallback if the build token can't set secrets | Ask for all keys on the form, store keys in KV                | Ask on the form, with one-line `openssl` hints | Simple and keeps keys out of the data store. Only used if the check in phase 3 fails.              |
| Where the license lives                       | Worker secret only, setup page                                | Setup page, secret still works                 | One-click users have no installer to set secrets.                                                  |
| Database for Docker                           | SQLite, Postgres                                              | SQLite (`node:sqlite`)                         | The SQL is SQLite. Same single-writer model as D1.                                                 |
| Replacing Workflows on Docker                 | Temporal, Inngest, BullMQ + Redis, own runner                 | Own runner on SQLite                           | Only `do` and `sleep` are used. No extra service.                                                  |
| Running Workers code on Node                  | Miniflare, workerd, adapters                                  | Adapters                                       | Smaller and clearer. Miniflare is a dev tool.                                                      |
| Node-only tables                              | In `migrations/`, separate file                               | `src/platform/node/schema.sql`                 | Cloudflare installs should not get unused tables.                                                  |
| Minimum Node for Docker                       | 22.12, 22.13                                                  | 22.13                                          | `node:sqlite` no longer needs a flag.                                                              |

## What success looks like

- After phase 1, `npm run check` passes and live installs keep running with no
  change.
- A new user clicks the button, types one password, and reaches the setup page
  without a terminal.
- A redeploy of a one-click install keeps its keys, and Amazon tokens stay
  readable.
- No key value appears in build logs, container logs or test output.
- `test/integration/*` passes on Cloudflare and on Node with the same files.
- On Docker, killing the container mid-run and starting it again finishes the
  run with no missing or doubled rows.
- `docker compose up` on a fresh server, then connecting a real Amazon account,
  gives synced reports readable through `/api/query` and MCP.
- No domain file in `src/control`, `src/load`, `src/registry`, `src/planner`,
  `src/marts` or `src/query` imports from `src/platform/node`.
