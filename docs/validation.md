# Validation and limits

## Purpose

Show what was checked, and what still needs a live account.

## Why

A passing unit test does not prove an Amazon report contract or a Cloudflare load limit.

## Architecture

Tests use three layers:

- Unit tests in Node check parsing, dates, report keys, encryption, SQL rules, the
  installer, and interfaces.
- Engine tests run inside workerd against local D1. They check claim fences,
  batches, publication, marts, and SQL limits.
- Runtime tests run the deployment bundle with local R2, KV, Workflows, and D1.

Amazon responses in these tests are fixtures. No live report was requested.

## Flow

The Workers end-to-end test does the full path:

1. Start the real Workflow from a saved database run.
2. Ask the mocked Ads API for a report.
3. Wait for its report status.
4. Download gzip bytes and save them in R2.
5. Parse exact IDs and decimals into chunks.
6. Stage and publish in D1.
7. Read the result through the HTTP SQL API and the status API.

## Plan of Action

### Checked in local tests

- Cloudflare login tests cover saved login, account choice, cancelled consent,
  and headless calls. Login commands use test responses. No live consent flow
  was approved by these tests.

- Deploy repeats reuse keys and named resources.
- Failed deploys keep state for retry. Missing or broken keys stop setup.
- Each install gets its own config and D1 database.
- CLI checks have no prompts, service calls, or secret output.
- Generated deploy config builds from a state folder outside the repo.
- Wrangler applies the D1 migrations from the generated config and skips
  applied files on a second run (checked by hand against a local D1).
- Cloudflare provisioning calls use test responses. A fresh live-account deploy
  still needs a check with real credentials.

- One owner under a claim race.
- One account limit shared by several jobs.
- Stable manual work after a claim or commit gap.
- A sleeping Workflow keeps its claim.
- A stopped Workflow can release its claim.
- A stale run cannot publish.
- Staging keeps old rows visible until commit.
- The same chunk loads once.
- Missing source parts and duplicate business keys fail.
- A newer empty result blocks an older non-empty replay.
- Identical data causes no extra live-row updates.
- Old staging rows can be cleared without breaking a saved commit retry.
- Job discovery and coverage writes use bulk SQL.
- Missing rows are removed from full replacement windows.
- Campaign totals use the right report grain.
- One-day reports refresh all seven recent days in a saved cycle.
- An old token error cannot block new credentials.
- SQL is one SELECT. Private tables and schema commands are rejected before D1 runs anything.
- SQL cannot read the credentials table.
- SQL has an outer row cap and a byte cap, including a single huge cell.
- Report IDs keep their exact text. Money is stored as a plain number.
- Missing JSON arrays and bad TSV headers do not become empty reports.
- Localized settlement amounts keep exact decimal values.
- Typed dates currently require ISO date input. Check other settlement date formats with a real report before enabling that marketplace.
- Orders keep source timezone dates and order line IDs.
- Late returns rebuild the original order.
- Unknown refund values stay NULL.
- Fees with no SKU are allocated across the order's SKUs.
- Repeated valid settlement fee lines keep their full value.
- An old settlement backfill cannot replace a later source revision.
- Conflicting financial documents with the same source time fail before publish.
- SKU case stays intact in joins.
- Setup input checks fail before any service change when fields are missing.

### Local parse benchmark

Run: `npm run benchmark -- 100000`.

Measured on this machine on 17 Oct 2026:

| Measure                        |       Result |
| ------------------------------ | -----------: |
| Synthetic Brand Analytics rows |      100,000 |
| Raw JSON                       |    17.05 MiB |
| Load chunks                    |           33 |
| Parse and chunk wall time      | 5.32 seconds |
| Node process CPU time          | 5.36 seconds |
| Peak whole Node process RSS    |   150.11 MiB |

This uses Node and a disk-backed bucket. RSS includes the Node runtime and fixture
generation. It does not measure a Worker's heap or prove the largest real report fits.

### Current hard limits

| Area                       | Limit                         |
| -------------------------- | ----------------------------- |
| Raw source body            | 2 GiB                         |
| Decoded report             | 512 MiB by default            |
| Decode wall time           | 240 seconds by default        |
| JSON or TSV field          | 1 MiB                         |
| Mapped row                 | 1 MiB                         |
| Load chunk                 | 2 MiB or 5,000 rows           |
| Direct API metadata page   | 16 MiB                        |
| Frozen input parts         | 500                           |
| Settlement discovery       | 100 pages                     |
| Portfolio discovery        | 100 pages                     |
| Report processing deadline | Six hours per source revision |
| Transient step errors      | Five retries                  |
| Automatic run retries      | Two more attempts             |
| Active runs                | 50 by default                 |
| Active runs per account    | Four by default               |
| D1 database size           | 10 GB (Cloudflare limit)      |
| SQL result                 | 1,000 rows, 2 MiB, 30 seconds |

The byte and time guards fail the run and keep old live data. A failed decoder
starts again from the saved raw file. Saved chunks are reused after a completed
decode. The engine does not try to seek into the middle of a gzip stream.

R2 raw manifests store the hash and the compression of the saved bytes. Compression
is checked from the bytes, which avoids an HTTP auto-decompression mismatch.

After three cancelled source attempts, the engine records still-missing daily or
weekly partitions as gaps. It does not invent an empty report. Backfill can then
move on. Existing published partitions stay intact. Use an explicit sync window
to try a gap again.

### Live checks still required

- A real return report must prove the event or RMA key. `sp_returns` is blocked.
- A real SB purchased-product report must prove the requested fields and key.
  `ads_sb_purchased_product` is blocked.
- Representative real reports must check the other request and field contracts.
- The largest real Brand Analytics report must be measured in deployed Workflows.
  Check peak memory, CPU, step count, row count, and row totals.
- A fresh Cloudflare setup must be run with buyer-owned credentials.
- A real account must prove report access, token rotation, lag, and quota pacing.

These are release checks. They need data and account credentials that were not
provided for this build.

## What success looks like

All local checks pass. Real source contracts and the largest file then pass on
the buyer's account before that account relies on the engine.
