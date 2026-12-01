---
id: '0039'
title: 'Cloudflare ingestion engine'
date: 2026-10-17
status: implementation baseline
related: ['0038', '0012', '0037']
---

# Sellerinfra: Cloudflare ingestion engine

One-line purpose: Give each buyer an Amazon data engine that runs entirely in their own Cloudflare account, with D1 as its database.

This file is the design baseline. See [README](README.md) for the built system and [validation](docs/validation.md) for checked behavior and remaining live checks.

## Purpose

Keep four rules:

- **Start each job once.** One account and report job has one active owner.
- **Remember what is done.** A failed window can retry. Backfill then keeps going.
- **Keep good data safe.** Readers see a whole report. Repeat loads add no duplicate data.
- **Make reads clear.** Tables have clear keys and measures. Queries show data age and gaps.

The basic flow is: **get report → save raw file → check data → publish it → mark the window done.**

## Why

Dagster already gives us separate jobs and clear failures. We want to keep that behavior with less to run.

The current engine uses Python, Dagster, dlt, ClickHouse, and Kubernetes. The product must be code that a buyer can deploy into their own accounts.

Cloudflare handles short work and long waits. R2 keeps the raw files. D1 holds the data and the small amount of job state.

Cloudflare does not remove Amazon quotas or D1 limits (10 GB per database, one writer at a time). We must limit API calls and writes. We must prove that the largest report fits a Worker before we port every job.

## Architecture

### Goals

- One repo, one TypeScript Worker project.
- One setup script for the buyer's Cloudflare account. D1, R2, KV, and the Worker are created there.
- One shared executor for backfill, refresh, retry, and raw replay.
- One Workflow attempt for one account, report job, and date window.
- Each report job runs and fails on its own.
- Raw reports can rebuild data without new Amazon calls.
- Read-only SQL through MCP and an HTTP API.

### Non-Goals

- Amazon consent screens. Clair runs the consent with its app and exchanges refresh tokens.
- Amazon Marketing Stream or campaign write tools.
- A dashboard or UI.
- A shared SaaS service. One deployment belongs to one buyer.
- Users, orgs, or row-level security. A buyer may still have many Amazon accounts.
- Moving old ClickHouse data into D1.
- Fetching history that Amazon no longer allows and we never archived.
- Keeping two engines in sync forever. Python stays as the reference during the port.

### What exists today

| Area                           | Source files                                                                                                       |
| ------------------------------ | ------------------------------------------------------------------------------------------------------------------ |
| Jobs and schedules             | `apps/ingestion/dagster_defs/jobs.py`, `schedules.py`                                                              |
| Stuck-run recovery             | `apps/ingestion/dagster.yaml`                                                                                      |
| Report pipelines               | `apps/ingestion/pipeline/ads_*.py`, `sp_*.py`, `vc_*.py`, `ext_product_details.py`                                 |
| Ads fields and mapping         | `apps/ingestion/libs/amazon/ads/helper_reports.py`, `ads_report.py`, `libs/amazon/schema/ch_schema.py`             |
| Date rules                     | `apps/ingestion/libs/amazon/ads/ads_utils.py`, `libs/amazon/asp/client.py`, `libs/amazon/brand_analytics/utils.py` |
| Source clients                 | `apps/ingestion/libs/amazon/ads/entity_list_client.py`, `libs/amazon/asp/client.py`, `clients/keepa.py`            |
| Current load and cursor        | `apps/ingestion/libs/pipeline.py`                                                                                  |
| P&L models and order           | `apps/ingestion/warehouse/models/*.sql`, `warehouse/pnl_assets.py`                                                 |
| Data checks                    | `apps/ingestion/scripts/verify_account_data.py`                                                                    |
| Existing TypeScript token call | `apps/backend/src/modules/integrations/clients/amazon-ads-client.ts`                                               |

There are 25 current report jobs in this scope. The target registry has 26. `ads_sb_purchased_product` has request fields and a model today, but no pipeline or Dagster job. Treat it as a new job with its own source test.

### Simple terms

- **Job:** one report type for one account.
- **Window:** the fixed dates or snapshot that a job must load.
- **Attempt:** one try at that window. A retry gets a new attempt ID.
- **Source part:** one Amazon report, vendor view, ASIN batch, or page set needed for the window.
- **Publish:** make a checked result visible in one database commit.

### Parts and roles

| Part                 | Role                                                      | New files                                     |
| -------------------- | --------------------------------------------------------- | --------------------------------------------- |
| Account API          | Store account details and encrypted tokens                | `src/api/accounts.ts`, `src/auth/*`           |
| Registry             | Define each report's fields, key, dates, and source parts | `src/registry/*`                              |
| Planner              | Pick one fixed window from saved coverage                 | `src/planner/windows.ts`                      |
| Dispatcher           | Claim due work, save it, then start its Workflow          | `src/control/dispatch.ts`, `src/scheduled.ts` |
| Workflow             | Fetch all source parts and call the load services         | `src/workflows/report-run.ts`                 |
| Loader and publisher | Stage rows, check them, then publish the full result      | `src/load/*`                                  |
| Reconciler           | Repair missed launches and failed run state               | `src/control/reconcile.ts`                    |
| Mart builder         | Update P&L for the orders that changed                    | `src/marts/*`                                 |
| Query service        | Run bounded SQL and show source details                   | `src/query/*`, `src/mcp/*`                    |

Keep report rules in the registry and pure services. The Workflow calls those services. It must not contain 26 sets of report logic.

### Browser setup and auth

One command opens Cloudflare, asks for the license key, creates the D1 database
and the other resources, deploys, then connects Amazon accounts. Each step has its own saved state. A retry reuses
valid access and the same cloud resources. A healthy deploy is reused when code
and settings match.

Clair is a stateless broker. It keeps the Amazon app secrets and the hash of each
license key, nothing else. Amazon consent runs through Clair's app and the refresh
token comes back to the installer, which stores it encrypted in the engine's
D1 database through the normal accounts API. Every hour the engine sends that refresh
token with the license key and gets a short-lived access token. A revoked license
stops the exchange. An install with its own LWA app pair never talks to Clair.

See [deploy](docs/deploy.md) and [the license broker](docs/clair-auth.md).

### Job registry

Every job defines:

- A name and version. Its account kind and required inputs.
- Schedule, source timezone, source lag, and allowed history.
- Window size and refresh range. These are separate settings.
- Source request fields and a fixed list of source parts.
- Parser, column types, required fields, row key, and money units.
- Write policy and the exact scope it may replace.
- Format, compression handling, and downstream tables to refresh.

The daily default is 02:00 in the account's source timezone. The weekly default is Monday at 03:00 in that timezone. Both can be changed per job. The dispatcher stores the next due time in UTC. A once-a-minute Cloudflare cron checks it.

Initial date rules:

- Ads: daily source rows. Fetch up to 30 days per request. Start from the allowed history floor. Refresh the trailing 30 days on each daily cycle.
- SP Ads starts with a 95-day history policy, except SP search terms, which Amazon keeps for about 65 days and returns empty beyond that; an empty window past the edge is recorded and backfill continues. SB and SD start with 60 days.
- Seller sales traffic: one-day ASIN requests. End no later than local today minus 2 days.
- Brand Analytics and search query performance: whole Sunday-to-Saturday weeks. Wait for a week to be available before marking it done.
- Vendor: at most 14 days per request. End no later than local today minus 4 days. Keep daily rows.
- Other Seller reports use their own source limits. Do not apply one common lookback or date rule to all of them.
- Listings and portfolios are current snapshots. They do not have a historical backfill cursor.
- Keepa refreshes a fixed set of ASINs whose last fetch is at least 7 days old. It does not invent historical snapshots.

Use half-open windows inside the engine: `start` is included and `end` is excluded. The Amazon adapter converts these to the API's date format and end rules. Store those actual request dates too.

All jobs below need a checked report contract before their migration ships. Every data key starts with `account_id`.

| Job                           | Account | Schedule | Window or source parts                                          |
| ----------------------------- | ------- | -------- | --------------------------------------------------------------- |
| `ads_sp_campaign`             | Ads     | Daily    | Daily campaign rows                                             |
| `ads_sp_campaign_placement`   | Ads     | Daily    | `spCampaigns`, grouped by `campaignPlacement`                   |
| `ads_sp_target`               | Ads     | Daily    | Daily target rows                                               |
| `ads_sp_search_term`          | Ads     | Daily    | Daily target and search-term rows                               |
| `ads_sp_advertised_product`   | Ads     | Daily    | Daily ad and ASIN rows                                          |
| `ads_sb_campaign`             | Ads     | Daily    | Daily campaign rows                                             |
| `ads_sb_campaign_placement`   | Ads     | Daily    | Daily campaign and placement rows                               |
| `ads_sb_ad`                   | Ads     | Daily    | Daily ad rows                                                   |
| `ads_sb_search_term`          | Ads     | Daily    | Daily keyword and search-term rows                              |
| `ads_sb_targeting`            | Ads     | Daily    | Daily target rows; handle keyword and target IDs                |
| `ads_sb_purchased_product`    | Ads     | Daily    | New job; purchased ASIN and attribution type                    |
| `ads_sd_campaign`             | Ads     | Daily    | Daily campaign rows                                             |
| `ads_sd_advertised_product`   | Ads     | Daily    | Daily ad and ASIN rows                                          |
| `ads_sd_targeting`            | Ads     | Daily    | Daily target rows                                               |
| `ads_portfolio`               | Ads     | Weekly   | All pages of one current snapshot                               |
| `sp_orders`                   | Seller  | Daily    | Order report windows                                            |
| `sp_returns`                  | Seller  | Daily    | Return report windows                                           |
| `sp_listings`                 | Seller  | Daily    | One complete current snapshot                                   |
| `sp_settlements`              | Seller  | Daily    | All pages and all matching generated documents                  |
| `sp_sales_traffic`            | Seller  | Daily    | One day per ASIN report                                         |
| `sp_ba_search_terms`          | Seller  | Weekly   | One whole week                                                  |
| `sp_ba_catalog_performance`   | Seller  | Weekly   | One whole week                                                  |
| `sp_search_query_performance` | Seller  | Weekly   | One week; all fixed ASIN batches from published listings        |
| `vc_sales`                    | Vendor  | Daily    | Both `MANUFACTURING` and `SOURCING` views                       |
| `vc_sales_traffic`            | Vendor  | Daily    | Daily rows within a bounded request                             |
| `ext_product_details`         | Ads     | Daily    | Batches of at most 100 ASINs from published advertised products |

An Ads account has 16 applicable jobs when Keepa is enabled. Keepa waits for its product input. Without a Keepa key it is `disabled`, not a failed backfill.

Required contract fixes:

- Use stable IDs in keys. Campaign and ad-group names are labels.
- SP target and search-term mappings must agree on `keyword_id`. Do not declare an unmapped `target_id`.
- Keep distinct ad IDs where the source has one row per ad and ASIN.
- Brand Analytics search terms must include `department_name` and `clicked_asin` in the weekly key.
- SB purchased-product rows must keep `attribution_type` with the purchased ASIN. Prove the full key with a real fixture.
- Prove the return event key with a real report. Do not guess that order, SKU, and date identify one return.
- Order rows use `amazon_order_id` and `order_item_id`. P&L groups lines by order and SKU.
- Preserve valid repeated settlement lines. Use a stable settlement identity and source line ordinal within its accepted revision. A corrected document replaces that settlement's full line set. Report/document IDs are source versions, not settlement identity. A whole-row hash is not an event ID.
- Request the actual purchase count for `orders`. Store `units` separately. The current SP campaign request does not include the draft's `purchases14d` field.
- Missing required IDs or measures fail validation. Unknown optional measures stay `NULL`. Do not turn every missing value into zero or an empty string.
- Duplicate source keys fail validation unless the contract names a valid grouping rule.

### One owner and safe starts

`control_pipeline_state` has one row per account/job. It holds `active_run_id` and `claim_version`.

D1 has no row locks or interactive transactions, so every claim is a read phase followed by one fenced batch. The batch's first statement fails unless the state row is still unclaimed at the version that was read and the account and deployment limits still hold. D1 runs the batch as one transaction and serializes writes, so a lost race rolls back and returns no run.

The dispatcher does this:

1. Read the state row, account, limits, and required inputs.
2. If an attempt already owns the job, return its ID.
3. Build the fixed plan and a `queued` attempt. Raise `claim_version` and set `active_run_id` in a fenced batch.
4. Commit before calling Cloudflare.

Then create the Workflow with the saved attempt ID. A crash between commit and create is safe. The next dispatcher pass retries that same launch.

Use a valid Workflow ID such as `run_<uuid-without-hyphens>`. Keep it below 100 characters. A work key can contain dates and job names in D1. Do not put colons in a Workflow ID.

The work key identifies the logical request. A new attempt has its own ID. `control_requests` stores the API key, body hash, safe response, and requested work separately from run IDs. One request may name many jobs. Repeating its key returns the same response. A retry after a failed attempt is allowed on the same day.

The reconciler checks queued and non-terminal attempts. It retries missing launches. It compares database state with Cloudflare state. It releases a claim only with that row locked and the expected attempt/version still present. Never replace a live sleeping Workflow just because its heartbeat is old.

Save `next_due_at` in the same transaction that marks an attempt terminal and releases its claim. Choose the next missing window, the next refresh time, a retry delay, or a blocked state. A finished Workflow must not update due time later after losing ownership.

### Backfill, refresh, and replay

All three use the same fetch, stage, and publish services.

| Mode      | Input                                      | What changes after publish                                   |
| --------- | ------------------------------------------ | ------------------------------------------------------------ |
| `sync`    | Next missing eligible dates                | Coverage advances only through complete dates with no gaps   |
| `refresh` | A covered range that may have newer values | Published versions and refresh time; no direct cursor change |
| `replay`  | Saved source manifests                     | Rebuild data from R2; no live ingestion cursor change        |

The planner reads the partition ledger, not only the cursor. Each day or week has a record of its last good source version. A 30-day request may publish 30 daily partitions. Keepa records source version and fetch time per `(asin, domain)`. A transport batch is not a stable partition.

A new account starts at its allowed history floor. After a window is published, the next missing window becomes due at once. Backfill does not wait for the next nightly cron. Due refresh work and other accounts get a fair share of starts.

If an old gap passes Amazon's history limit, record it as `unavailable`. Do not claim it was loaded. The planner can still fill newer dates. Status must show the lost range.

An empty result advances coverage only when all source parts prove the scope is complete. A missing report, unfinished report, missing listing input, or unverified cancellation does not prove zero rows.

A retry reuses completed raw source parts. It fetches only parts still missing or failed. A replay performs no Amazon calls.

Give each new source plan a rising source generation. Replay keeps the original generation. An older replay cannot overwrite a newer accepted result, including a newer empty result. Rebuild overlapping archives oldest to newest in a separate target, then check and promote that target. For live replay, reject a stale source scope with 409.

### Safe loads and publication

Use three write policies:

- **Complete window:** replace the rows for the exact dates and source dimensions covered by a complete report.
- **Snapshot:** replace one account's complete current set after all pages load.
- **Key merge:** update named entity or event keys. Missing rows do not mean deletion.

Load parsed rows into `staging` first. Each batch is keyed by attempt, immutable source revision, and source row or declared business key. Retrying a committed batch must not add duplicate staged rows. Replacing a failed source creates a new revision. Old revision rows cannot enter its replacement's published result.

A malformed business row fails the window in v1. Keep its raw source and a safe error. Do not silently skip rows and mark the window complete. Keep separate counts for invalid, unchanged, inserted, updated, and deleted rows.

The publish transaction must:

1. Lock the account/job row. Re-read this run and return its saved result if publication already committed. This check happens under the lock and before the active-claim check.
2. Verify `active_run_id`, `claim_version`, account state, and accepted source order while holding that lock.
3. Check that all required parts and staged rows passed validation.
4. Insert new rows and update changed rows. Delete absent rows only inside a complete replacement scope.
5. Refresh direct daily totals for that scope. Remove aggregate groups that disappeared.
6. Record the good source version, including a valid empty result, in `control_partitions`.
7. Save affected order IDs for P&L. Include old, new, and deleted rows.
8. Update sync coverage where allowed. Save result counts. Mark the attempt `ok`. Release its claim.
9. Commit all of this together.

Step 8 also saves the next due time. Further backfill is due now; otherwise use the next scheduled refresh. No later step is needed to preserve that decision.

Use a stable `_row_hash` of normalized business columns. Skip unchanged live-row updates. Control and staging writes may still occur. Keep `_loaded_at` as the last content change; keep original source capture time in the partition ledger. A replay updates publish time, not source freshness.

Readers keep seeing the last good data until commit. For a very large snapshot, a checked generation and one active-generation pointer may replace a large merge. The view must still expose one whole generation.

Each write is one batch. Never wait for Amazon, parse, or sleep between a read and the batch that depends on it without re-checking the claim in the batch.

### Raw files and large reports

Archive every source response before parsing. This includes portfolios, Keepa, and every page or source part.

The raw manifest records account/job, fixed window, source parts and revisions, request options, report/document IDs, format, charset, actual compression, checksum, byte count, source generation, original capture time, and job/parser versions.

Store raw files and immutable manifests in R2. Keep their keys and state in D1. Workflow step results carry small IDs and counts, not whole reports or tokens.

Honor source compression metadata. An SP-API report may be plain text. Get a fresh document URL inside a download attempt when needed.

Parse streams within a measured CPU and memory budget. For a large load, create bounded independent chunks once and resume by chunk key. Do not keep reopening one gzip from byte zero to skip earlier rows.

Chunking does not remove the first decode limit. Phase 0 must test the largest real Brand Analytics file. If that decode does not fit, reduce the allowed source scope where possible. Leave that report blocked until an explicit parser design change is agreed.

### Limits and credentials

- Use a shared API budget for the real provider quota scope: app, selling partner/profile, region, and operation as required. Two internal marketplace rows must not bypass one shared quota.
- Store API pacing in `control_api_budgets`. Claim a permit with one conditional update. If none is due, return a wait time. After sleeping, check again.
- Retries also need a permit. Honor Amazon retry hints. Use backoff and jitter. A start delay alone is not a rate limiter.
- Start with at most five transient retries per external step and two automatic new attempts per failed window cycle. Store retry due times. After that budget, wait for the next scheduled cycle or an explicit retry. Permanent auth, access, contract, and input errors stay blocked until their cause changes.
- D1 serializes writes to a database. Publication batches stay small enough to finish inside D1's 30 second statement limit.
- Set configurable admission limits per account and deployment. Count waiting attempts in those application limits. Daily work must not be starved by one long backfill.
- Encrypt refresh tokens and per-account client secrets with AES-GCM under `TOKEN_ENC_KEY`.
- Use deployment LWA secrets by default. Allow account overrides. Get a valid access token inside each API step. Do not save an access token as a long-lived Workflow step result.
- Cache access tokens in KV with an expiry margin. Include `credentials_version` in the cache key. On expiry, force one refresh. On `invalid_grant`, mark the account `needs_reauth` and stop new calls without Workflow retries.

Cloudflare gives us many waiting jobs. It does not promise unlimited writes. The load test sets supported account and row volumes.

### Read access

SQLite has no schemas, so table names carry the role:

- `control_*`: private account and job state.
- `staging_*`: private loads that are not published.
- Report tables named after their job, plus `agg_ads_daily` and the P&L marts: published data.
- Views `accounts`, `ads_daily`, `sales_daily`, `orders_pnl`, `sync_status`, `source_freshness`, `mart_status`: safe reads.

Use the D1 binding `DB` for everything. There is no reader role: the query service accepts one `SELECT`, rejects any reference to a private table, wraps the statement as a subquery with the row cap, and lets D1's 30 second limit bound the time.

Expose these read views:

| View          | Meaning                                                                                |
| ------------- | -------------------------------------------------------------------------------------- |
| `accounts`    | Safe account labels, business key, marketplace, currency, and timezone                 |
| `ads_daily`   | Campaign totals from SP, SB, and SD campaign reports only                              |
| `sales_daily` | Seller daily ASIN sales/traffic from `sp_sales_traffic`; orders are a separate measure |
| `orders_pnl`  | Order and SKU P&L from the checked mart chain                                          |
| `sync_status` | Job state, source coverage, gaps, and raw/mart freshness                               |

Do not add campaign, placement, target, and search-term totals together. They overlap. Do not add unlike currencies or both vendor views without an explicit choice.

Each table/view has a short description. State what one row means, units, attribution period, canonical sources, join keys, and example SQL. IDs stay text. Money uses `REAL`. Unknown optional values stay null.

The query executor must:

- Parse exactly one `SELECT` query, including a read-only `WITH`. Reject writes and extra statements.
- Reject private tables and schema commands before running anything. D1 limits each statement to 30 seconds. Freshness metadata is read right after the result.
- Enforce at most 1,000 result rows and 2 MiB of encoded output. An inner `LIMIT` or a large cell cannot bypass these caps. Cancel work that exceeds its limits.
- Return column types, rows, row count, truncation, and source coverage/freshness. If source use cannot be resolved, report freshness as unknown.
- Show raw freshness and P&L freshness separately. Never present a gap as zero sales.

MCP tools are `list_accounts`, `list_tables`, `describe_table`, `query_sql`, and `sync_status`. `/api/query` shares the same executor. MCP accepts one access key as a bearer header; OAuth with the same key remains for apps that need a browser login. Validate token audience/resource.

### P&L updates

A source publish marks affected order IDs dirty. Find their original order dates. A return fetched in October may change a September order.

Use one mart publisher per account. Run `returns_clean → orders → final_fees → fees` in order. Publish a checked set of dirty orders in one transaction. New dirty work arriving during a build must remain queued.

Save the consumed source versions and successful build time in `control_mart_state`, even for an empty or unchanged result. Pending dirty work makes the affected P&L scope stale. Rebuilding old sources does not make their source data newer. Do not infer mart freshness from output `_loaded_at`.

Test a two-SKU order and an order with only non-SKU fees. The existing SQL has joins and allocation paths that need correction. Copying its row count is not proof of correct money totals.

### Data model

All timestamps below are ISO-8601 UTC text. Window dates belong to the saved source timezone. IDs are text. JSON fields are stored as JSON text. Fields marked optional may be null.

**`control_accounts` — one Amazon account and marketplace.**

- `id`: primary key. `kind`: `ads`, `seller`, or `vendor`.
- `amazon_id`, `marketplace_id`, `country_code`, `region`: required source scope. Unique on `(kind, amazon_id, marketplace_id)`.
- `business_key`: required owner-set label/ID linking Ads, Seller, and Vendor data. It is not an org or tenant.
- `name`, `advertiser_id`: optional source labels.
- `currency_code`, `source_timezone`: required. Derive from the verified profile/marketplace or require them at intake.
- `refresh_token_enc`: required text. `lwa_client_id` and `lwa_client_secret_enc`: optional overrides.
- `credentials_version`: required integer. Raise it on token replacement.
- `status`: `active`, `paused`, or `needs_reauth`. `last_error`, `last_mint_ok_at`: optional.
- `created_at`, `updated_at`: required.

**`control_pipeline_state` — one account/job.**

- Primary key `(account_id, job)`. `enabled`: required boolean.
- `coverage_start`, `cursor_end`: optional dates. The cursor caches the last gap-free published date from the coverage start. It is not proof that every later date is loaded.
- `next_due_at`, `last_success_at`, `last_refresh_at`: optional timestamps.
- `active_run_id`: optional reference to `runs`. `claim_version`: required bigint.
- `last_error`, `blocked_reason`: optional. Snapshot jobs use freshness, not a historical cursor.

**`control_runs` — one attempt.**

- `id`: primary key and valid Workflow ID. `account_id`, `job`: required.
- `work_key`, `attempt_number`: required. Unique `(work_key, attempt_number)`. `request_id`: optional reference to the saved API request. Scheduled work uses a unique schedule-slot work key.
- `root_run_id`, `retry_of`: optional run references. Retries keep the root plan and source records.
- `mode`: `sync`, `refresh`, or `replay`. `plan`: required small JSON text with fixed dates/scope, source timezone, as-of date, target, source generation, and job/parser versions. Large input lists live in an immutable R2 plan manifest.
- `status`: `queued`, `running`, `waiting`, `blocked`, `ok`, `failed`, or `cancelled`.
- `claim_version`: required. `available_at`: required timestamp for dispatch or retry.
- `step`, `error_code`, `error`, `heartbeat_at`, `started_at`, `finished_at`: optional.
- `rows_seen`, `rows_invalid`, `rows_unchanged`, `rows_inserted`, `rows_updated`, `rows_deleted`: required bigint counters, default 0.
- `published_result`: optional JSON text saved in the publish transaction. A repeated publish returns this result.

**`control_run_sources` — the saved parts of one root plan.**

- `id`: primary key. Required `root_run_id`, stable `part_id`, and `source_revision`. Unique `(root_run_id, part_id, source_revision)`.
- Required request fingerprint and immutable source-plan manifest key. The completed window manifest pins one accepted revision for each part.
- `report_id`, `document_id`, `raw_manifest_key`, `chunk_manifest_key`: optional until that step completes.
- `status`: `planned`, `requested`, `ready`, `archived`, or `failed`.
- `source_generation`, `captured_at`, `checksum`, `byte_count`, `row_count`: set as the source completes.
- A replacement report gets a new revision and row. Keep the prior record. Archived objects are immutable. A retry reuses a good source reference rather than replacing its bytes.

**`control_partitions` — the last good result for one data scope.**

- Primary key `(account_id, job, partition_key)`. A key is a day, week, stable settlement identity, stable entity key such as `(asin, domain)`, or `current` snapshot. Report IDs and batch membership are not partition keys.
- `window_start`, `window_end`: optional dates. `status`: `published` or `unavailable`.
- `source_generation`, `raw_manifest_key`, `published_run_id`, `row_count`, `is_empty`: set for published data.
- `source_captured_at`: original source fetch time. `published_at`: latest publish time. Replay preserves source age. `last_refresh_at` changes only after a successful new source fetch, not raw replay.
- `reason`: optional. Unavailable history is a gap, not successful coverage.
- Keep publication/source history in `runs`, `run_sources`, and R2. This table points to the accepted current version.

**`control_api_budgets` — shared API pacing.**

- `scope_key`, `operation`: primary key. Required `next_allowed_at` and pacing settings.
- Update with a row lock. Do not hold a database session while waiting for a slot.

**`control_requests` — durable API requests.**

- `id`: primary key. `idempotency_key`: required and unique. `body_hash`, method, and path identify the request body and destination.
- `work_items`: validated JSON text with account/job, mode, range or manifest/root references, dispatch state, and result references. Never store plaintext secrets here.
- `safe_response`: the saved response returned for a repeated key. `created_at`: required.
- Save request intent and account/job state together. The dispatcher links pending work items to attempts under the same claim transaction. A multi-job request may link several runs or existing active jobs.

**`control_mart_queue` — changed order work.**

- Primary key `(account_id, order_id)`. Required dirty version and due time. Optional active build ID and last error.
- A successful build clears only the dirty version it read. A later version stays due.

**`control_mart_state` — successful P&L work.**

- Primary key `(account_id, order_id)`. Required last successful build ID/time and consumed source versions. Record completed empty results too.
- Combine this record with dirty queue state and original source capture times for P&L freshness.

**`d1_migrations`** tracks applied SQL files.

Every published source table has `account_id`, its declared business columns, `_row_hash`, `_loaded_at`, and source provenance. Unique keys and required key columns are enforced by D1. Date tables have an `(account_id, source date)` index. Add other indexes from actual query plans.

### Endpoints

Admin endpoints use `ADMIN_API_KEY`. Never return raw secrets.

| Method | Path                       | Result                                                                                      |
| ------ | -------------------------- | ------------------------------------------------------------------------------------------- |
| POST   | `/api/accounts`            | Validate and save an account; durably make its jobs due; 201 new or 200 existing            |
| PUT    | `/api/accounts/:id/token`  | Replace token, raise credentials version, resume eligible work; 200                         |
| PATCH  | `/api/accounts/:id`        | Pause/resume or update safe labels; 200                                                     |
| GET    | `/api/accounts`            | Safe account details, job state, and errors                                                 |
| POST   | `/api/sync/run`            | Save selected jobs in `sync` or `refresh` mode; 202 with request ID and job/work references |
| POST   | `/api/sync/runs/:id/retry` | Save a new attempt request for terminal retryable work; 202                                 |
| POST   | `/api/sync/replay`         | Save manifest work in source order; 202 or 409 for stale live replay                        |
| GET    | `/api/sync/status`         | Active attempt, next due time, covered ranges, gaps, and freshness                          |
| POST   | `/api/query`               | Bounded read-only SQL                                                                       |
| POST   | `/mcp`                     | OAuth MCP endpoint over Streamable HTTP                                                     |
| cron   | `* * * * *`                | Check due work, launch intents, recovery, and dirty mart work                               |

Mutation requests use an idempotency key stored in `control_requests`. Repeating the key and body returns the saved request result. Reusing it with a different body or path returns 409. Pending work survives admission limits. Attempt IDs appear when dispatch claims the work. A busy account/job returns its active work reference. Coalesce an identical request; keep a different requested range or mode pending. Never silently drop it or start a second owner.

## Flow

### Add an account

1. Intake validates the account, marketplace, business key, token, currency, and timezone.
2. Mint once to check the token. For Ads, verify the chosen profile on the right region host.
3. Encrypt secrets. Upsert the account in its marketplace scope.
4. In the same transaction, create missing job-state rows and make enabled jobs due. Keep existing progress on reconnect.
5. Return the saved account. The dispatcher can start work after the request ends. A temporary Cloudflare launch failure does not undo the account.

### Run one window

1. The dispatcher claims due work and saves a fixed plan plus a queued attempt.
2. It starts the Workflow with that attempt ID. A repeated dispatch uses the same ID.
3. The Workflow checks its current claim and account state. Freeze the dependency snapshot/version and required input keys once. For generated reports, save ASIN batches and vendor views before creating those reports.
4. Each API step gets a permit and a valid token. For pregenerated reports and paged sources, run a durable discovery phase with the fixed filters. Follow all pages and save the complete source set before loading. Retries reuse that saved set. For requested reports, create the saved parts and reuse a provider duplicate report ID when one is returned.
5. Poll with durable sleeps. Use a saved deadline per source report, initially 6 hours. Read time and retries count toward that deadline. Do not infer a wall deadline from a count of sleeps.
6. Archive all parts and pages in R2. Honor actual compression and refresh expired document URLs.
7. Parse and stage rows. Validate the full planned scope. Missing required parts leave the window incomplete.
8. Publish once. Save the result and release the claim in the same transaction as the data change.
9. The dispatcher follows the due decision saved at publish. Refreshes and other accounts keep their place in the queue.
10. The mart builder handles dirty orders. Status shows its progress separately.

### Fail and recover

1. Transient API, R2, and database errors retry with backoff. Each external retry still follows its API budget.
2. A terminal error is recorded in a durable failure step. Under the claim lock, save failure/block state and the next retry or scheduled time before releasing ownership. Published data and coverage stay unchanged.
3. If cleanup could not run, the reconciler uses Cloudflare state to repair the row with the same claim lock.
4. A retry gets a new attempt ID and the same fixed plan. It reuses archived source parts and restarts staging safely.
5. A replaced or cancelled attempt cannot publish after its claim version is no longer current.
6. Bad credentials block new work for that account until token replacement. Other accounts and jobs keep running.

### Read the data

1. The client lists tables or reads a table description through MCP.
2. It chooses a clear read view or a known published source table.
3. The shared query service checks SQL and runs it with the reader role and result limits.
4. It returns data, types, truncation, coverage, and separate raw/mart freshness.

```mermaid
flowchart TD
  A[Account added or job due] --> B[Save claim and queued attempt]
  B --> C[Workflow for one fixed window]
  C --> D[Fetch all source parts]
  D --> R[(R2 raw files)]
  R --> S[Stage and check]
  S --> P[Publish whole result]
  P --> N[Next missing window]
  N --> B
  P --> M[Update affected P&L orders]
  P --> Q[Read views and bounded SQL]
  M --> Q
  E[Failure recovery] -. safe new attempt .-> B
```

## Plan of Action

### Phase 0: Prove one complete job

Goal: one Ads job can fetch, publish, retry, replay, and answer a query safely.

Files: `wrangler.jsonc`, `package.json`, `migrations/0001_control.sql`, `migrations/0002_ads.sql`, `src/db/*`, `src/auth/*`, `src/api/accounts.ts`, `src/amazon/ads-client.ts`, `src/registry/ads/sp-campaign.ts`, `src/planner/windows.ts`, `src/control/*`, `src/workflows/report-run.ts`, `src/load/*`, `src/query/*`.

- [ ] Create the Worker project and migrations with R2, KV, Workflow, and D1 bindings. Add the control, staging, data, and read tables and views. Add migration repeat-run and transaction tests. Verify with `wrangler deploy --dry-run`.
- [ ] Implement encrypted account intake and per-step token resolution in `src/api/accounts.ts` and `src/auth/*`. Keep progress on reconnect and version token caches on replacement. Add tests for bad tokens, marketplace scope, encrypted values, and `needs_reauth` recovery.
- [ ] Implement `claimNextRun`, request idempotency, launch retry, and reconciliation in `src/control/*` using atomic admission and the locked account/job row. Add tests for competing starts, the last free admission slot, a multi-job request repeated after a lost response, same-day retry, sleeping runs, and a stale attempt trying to publish.
- [ ] Implement the fixed SP campaign contract, planner, source archive, staging, and publication in `src/registry/ads/sp-campaign.ts`, `src/planner/windows.ts`, and `src/load/*`. Request real orders and units separately. Add tests for a crash before publish, a commit before lost checkpoint, a removed row, a valid empty window, and an identical replay.
- [ ] Implement the first `read.ads_daily` view and shared read-only query executor in `src/query/*`. Add tests for raw freshness, SQL write rejection, nested limits, large cells, a 25-second timeout, and correct totals while a new report is staged.
- [ ] Add a Worker-runtime parser benchmark and Workflow failure tests under `test/`. Run a saved largest-file fixture through the real parser path. Record CPU, memory, input bytes, and decoded rows before approving the all-Workers parser design.

Verification: automated tests prove one owner, whole-report visibility, safe retry, zero extra live-row writes on identical data, and rebuild from R2 with Amazon calls blocked.

- [ ] [DO NOT ATTEMPT] Manual check: use a dev account to run `ads_sp_campaign`, pause it across token expiry, query during loading, and replay its raw manifest. Record the known totals and resource use.

### Phase 1: Prove the other report shapes

Goal: snapshots, weekly source parts, and Seller daily data use the same safe path.

Files: `src/amazon/sp-client.ts`, `src/registry/sp/*`, `src/registry/vc/*`, `src/registry/ads/portfolio.ts`, `src/load/parsers/*`, `migrations/0003_sp.sql`.

- [ ] Implement SP-API reports, document listing, TSV/JSON parsing, and compression handling in `src/amazon/sp-client.ts` and `src/load/parsers/*`. Add tests for paged lists, expired URLs, throttling, plain and gzip input, pending reports, and complete empty reports.
- [ ] Implement listings and portfolio snapshots with full-page validation, plus one-day sales traffic in the registry and publisher. Add tests for a failed final page, an empty valid snapshot, a crash after the second batch, and correct daily ASIN totals.
- [ ] Implement fixed ASIN batches for search query performance and both vendor views through the source-part contract. Add tests proving that one missing part prevents publication and cursor advance. Keep a missing dependency blocked until a useful source snapshot is published.
- [ ] Define checked keys and write scopes for orders, returns, and settlement documents in `src/registry/sp/*`. Add real report fixtures and tests for repeated charge lines, corrected documents, and distinct return events before shipping those migrations.

Verification: each shape passes the same race, failure, replay, and read tests as Phase 0.

### Phase 2: Make business queries correct

Goal: Ads, Seller, and P&L views answer common questions with clear meaning.

Files: `src/load/rollups.ts`, `src/marts/*.sql`, `src/marts/run.ts`, `src/query/catalog.ts`, `src/mcp/*`, `src/api/query.ts`, `migrations/0004_read.sql`.

- [ ] Implement canonical daily aggregates and their descriptions in `src/load/rollups.ts` and `src/query/catalog.ts`. Keep currency and attribution explicit. Add tests for overlapping Ads reports, changed values, vanished groups, and joins across business-linked accounts.
- [ ] Port the four P&L models with dirty-order tracking, saved build/source freshness, and one mart publisher per account in `src/marts/*`. Fix SKU join and fee-allocation errors. Add tests for late returns/fees, two-SKU orders, non-SKU-only fees, empty/unchanged builds, and dirty work arriving during a build.
- [ ] Implement MCP OAuth and the five read tools in `src/mcp/*`, sharing `src/query/*` with `/api/query`. Add tests for the access key, resource-bound tokens, hidden credentials, column types, output limits, unknown freshness, and source/mart gaps.

Verification: approved SQL cases match hand-checked values. Queries remain bounded and correct during concurrent loads. P&L status can be stale without falsely marking raw ingestion failed.

- [ ] [DO NOT ATTEMPT] Manual check: connect Claude or ChatGPT to MCP and ask for spend by campaign, daily Seller sales, and P&L for an order with a late return.

### Phase 3: Port the full registry and prove operations

Goal: all 26 planned jobs run under the same tested rules.

Files: `src/registry/{ads,sp,vc,ext}/*`, `src/amazon/keepa-client.ts`, `src/scheduled.ts`, `src/control/*`, `src/alerts.ts`, `migrations/0005_remaining_jobs.sql`, `test/fixtures/*`.

- [ ] Port the remaining report contracts and add the new SB purchased-product job in `src/registry/*`. Include current request fields, stable keys, source limits, and fixtures for every mapping. Add tests for the known key corrections and for all 26 unique registry entries.
- [ ] Implement Keepa key-scoped refresh, source age, and raw capture in `src/registry/ext/keepa.ts` and `src/amazon/keepa-client.ts`. Add tests for stale ASIN selection, batches of at most 100, changed batch membership, stale entity replay, partial batches, and disabled state without a key.
- [ ] Complete due-time scheduling, quota budgets, write slots, and fair admission in `src/scheduled.ts` and `src/control/*`. Add tests for timezone boundaries, weekly readiness, new job discovery, expired history gaps, backfill continuation, and daily work under a large backlog.
- [ ] Implement safe status responses and optional daily failure alerts in `src/api/sync.ts` and `src/alerts.ts`. Isolate alert errors from ingestion. Add tests for queued, waiting, blocked, disabled, failed, partial-coverage, and successful states.
- [ ] Add a mixed-load test under `test/` for the agreed account count, largest files, write load, and read queries. Record throughput, query latency, costs, and limits. Compare keys, date coverage, and metric values against approved fixtures and the Python engine.

Verification: all applicable jobs have source fixtures and checked outputs. Three scheduled cycles need no manual retries. Differences from Python are explained by source evidence, not hidden by a row-count tolerance.

### Phase 4: Package deployment and rebuild docs

Goal: a buyer can deploy, inspect progress, and recover data with clear commands.

Files: `scripts/setup.sh`, `scripts/deploy.ts`, `README.md`.

- [ ] Write repeat-safe setup scripts for a buyer-owned Cloudflare account. Create D1, R2, KV, secrets, and the Worker, and apply migrations. Add script checks for a fresh setup, a repeated setup, and missing required settings.
- [ ] Write `README.md` and `CLAUDE.md` with the four rules, setup, account intake, the 26 jobs, dates, read examples, retry/replay, key conventions, and usage-based costs. Include exact supported load and parser limits from Phase 3.
- [ ] [DO NOT ATTEMPT] Manual check: a second person deploys on fresh accounts, adds an account, sees progress, runs a read query, and rebuilds one table from R2 without help.

### Error handling

| Case                                | Action                                     | What the owner sees                                 |
| ----------------------------------- | ------------------------------------------ | --------------------------------------------------- |
| Bad intake or token                 | 400; save no invalid account               | Safe field or LWA error code                        |
| Wrong admin/OAuth auth              | 401 or 403                                 | Access denied                                       |
| Reused key with a changed body      | 409                                        | Existing request ID and conflict                    |
| Duplicate start or active owner     | Return saved/active work ID                | One job in progress                                 |
| Amazon 429 or temporary outage      | Budgeted retry with backoff                | Waiting; fail after the retry budget                |
| `invalid_grant`                     | Block account; do not retry                | `needs_reauth`                                      |
| Report access or entitlement denied | Block only that job; no retry loop         | Required access or setting                          |
| Report failed or deadline passed    | Fail attempt; keep good data               | Step, reason, and retry link                        |
| Required source not ready           | Wait or block; no cursor advance           | Missing report or dependency                        |
| Invalid row, schema, or key         | Block the window; preserve raw input       | Safe validation error                               |
| Expired document URL                | Get fresh metadata and retry               | Usually no action needed                            |
| Load fails before publish           | Retry staging; keep old visible data       | Attempt failure, unchanged coverage                 |
| Publish committed but response lost | Return saved publish result                | One successful data change                          |
| Runtime dies before cleanup         | Reconciler repairs state                   | Failed/retrying attempt; no permanent running state |
| Stale replay                        | 409; no live data change                   | Newer accepted source reference                     |
| Query over time limit               | Cancel; 408 API error or MCP tool error    | Ask to narrow the query                             |
| Result over row cap                 | Return bounded rows with `truncated: true` | Clear truncation flag                               |
| A cell cannot fit the byte cap      | Cancel; 413 API error or MCP tool error    | Ask for smaller fields or aggregates                |

Use structured logs with account ID, job, attempt ID, source part, step, and safe error code. Never log tokens, client secrets, or signed report URLs.

### Testing requirements

Use Vitest and the Cloudflare Worker test runtime with local D1. Nothing else needs to be installed.

Pure tests cover planners and mappings. Runtime tests must also cover persisted steps, retry exhaustion, sleeps, and lost checkpoints. Fake inline steps alone are not enough.

Required acceptance cases:

- Two competing starts leave one active publisher.
- A lost launch or create response is recovered with the saved ID.
- Repeating a multi-job request preserves all saved work. Competing jobs cannot oversubscribe the last admission slot.
- A resume after midnight keeps the same plan.
- A report that waits longer than token life still completes.
- A crash before publish leaves the last good result visible.
- A retry after commit returns the saved result without a second data change.
- An old attempt cannot publish after claim replacement.
- Valid empty data advances coverage; missing source data does not.
- Every required ASIN batch and vendor view completes before publication.
- A corrected complete report removes stale rows and stale aggregate groups.
- Replaying identical data changes no live business rows.
- Raw replay works with Amazon calls blocked and respects newer source versions.
- Source replacement cannot mix staged revisions. A replay cannot change source age or regress an entity moved to another batch.
- A late return updates the original order's P&L once.
- Known key, orders/units, SKU, and fee-allocation cases match checked values.
- Queries during loads see whole results and honest freshness.
- The largest supported report fits measured runtime limits.

### Code changes summary

All implementation files belong to the new `sellerinfra` repo. This monorepo only holds this spec and the Python comparison source.

- `src/control/*` and `src/db/*`: claims, saved starts, state, quotas, and recovery.
- `src/registry/*` and `src/planner/*`: report contracts and fixed plans.
- `src/amazon/*` and `src/auth/*`: source clients and secret handling.
- `src/load/*`: raw/chunk manifests, staging, checks, and atomic publish.
- `src/marts/*` and `src/query/*`: business outputs and clear reads.
- `src/api/*` and `src/mcp/*`: shared service entry points.
- `migrations/*`, `scripts/*`, `test/*`, and docs: repeatable setup and proof.

Implementation order is Phase 0 through Phase 4. Prove safety and reads on one job before expanding the registry.

### Decisions made

| Question                | Decision                                                    | Why                                                            |
| ----------------------- | ----------------------------------------------------------- | -------------------------------------------------------------- |
| Runtime                 | Cloudflare Workers and Workflows                            | Long waits do not need our own running server                  |
| Main store              | Cloudflare D1 in the buyer's account                        | No external database, no bill for a small install              |
| Durable work unit       | One account/job/window per Workflow attempt                 | Clear retry and completion boundary                            |
| Parallel ownership      | One active attempt per account/job                          | Stops overlapping publishers                                   |
| Daily and backfill code | One executor; separate plan modes                           | Shared load rules without mixed cursor rules                   |
| Source archive          | Immutable R2 files plus manifests                           | Rebuild without Amazon; preserve source order                  |
| Data visibility         | Stage, check, then publish                                  | A failed load keeps the old good result                        |
| Duplicate promise       | One published data effect                                   | A lost Amazon response may still cause another remote request  |
| Coverage                | Partition ledger plus a cached cursor                       | Empty results, holes, and source versions stay clear           |
| Account model           | One marketplace-scoped row with token and business key      | Simple ownership and useful cross-source joins                 |
| Read model              | Published tables and documented views                       | Correct totals and clear measure meaning                       |
| Query enforcement       | SQL text check, subquery wrap, row/byte limits, D1 time cap | D1 has no roles; a SELECT cannot write in SQLite               |
| Transactions            | Read, then one fenced batch                                 | D1 has no interactive transactions                             |
| Costs                   | Document measured usage                                     | Workers, Workflow steps/state, R2, and D1 storage can add cost |

### Open questions

- What account count, daily row volume, and query latency define the first supported load? Agree these before Phase 3 testing.
- Does the largest Brand Analytics decode fit the Worker? Phase 0 must answer this before the full parser port.
- What is the verified return-event key? Keep that migration blocked until the real fixture proves it.
- Does the new SB purchased-product fixture prove its full row key and measures?
- Are Vendor jobs required in the first sold release? They remain in the target registry until that scope is changed.
- Which alert transport is supported in the buyer's account? Alerts stay optional and do not block ingestion.

### Platform references

Check these again when implementation starts. Pin tested package versions.

- [Workflow rules and replay](https://developers.cloudflare.com/workflows/build/rules-of-workflows/)
- [Workflow limits and valid IDs](https://developers.cloudflare.com/workflows/reference/limits/)
- [Workflow pricing](https://developers.cloudflare.com/workflows/reference/pricing/)
- [D1 limits](https://developers.cloudflare.com/d1/platform/limits/)
- [D1 batch and transaction behavior](https://developers.cloudflare.com/d1/worker-api/d1-database/#batch)
- [Worker and Workflow test APIs](https://developers.cloudflare.com/workers/testing/vitest-integration/test-apis/)
- [Amazon report document download](https://developer-docs.amazon/sp-api/docs/retrieve-a-report)

## What success looks like

- A buyer deploys with one setup script and no Docker in the deployed system.
- Account intake saves every enabled job as due within one minute. Starts follow the configured limits and source readiness.
- Each due account/job has one active owner. A failed attempt can retry that day.
- Backfill continues on its own. Gaps and unavailable history stay visible.
- Failed loads never replace good live data with a partial report.
- Loading the same source twice adds no duplicate rows and changes no unchanged business rows.
- Raw files replay without Amazon calls or source-version regressions.
- Keys, metric values, date coverage, and P&L match approved source cases. Row counts alone are not the test.
- Common MCP queries return correct, bounded results and clear raw/mart freshness while jobs run.
- Three scheduled cycles complete without manual recovery. Setup docs state measured cost and capacity.
