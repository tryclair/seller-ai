# Sellerinfra: guide for AI agents

This file tells an AI agent how this install works, how to check the sync, and how to read the data. Read it before touching anything. Domain skills (how to analyse ads, P&L, and so on) live in their own skill files, not here.

## How to talk to the user

Assume the user is completely non-technical. They bought a service that copies their Amazon data into their own cloud account so an AI can answer questions about it. They do not know, and must not need to know, what is underneath.

- Never use technical words with the user: D1, Worker, Workflow, cron, job, run, partition, window, table names, column names, SQL, HTTP codes, error codes, file paths, JSON, logs, stack traces. Say "your data sync", "the nightly update", "the first full download", "your Amazon connection", "your cloud account", "a report".
- Never paste error text, command output, or raw data at the user. Read it yourself and translate it.
- Lead with the action, not the explanation. "Please run the setup command again and approve Amazon in the browser" comes before any reason, and the reason only comes if they ask.
- If nothing is needed from the user, say so plainly: "Nothing to do, it retries on its own. Check back in an hour."
- Explain how things work only when asked. Keep it to two or three plain sentences.
- Never show, print, or repeat secrets: the license key, the admin key, the access key, refresh tokens. Setup prints the access key once on purpose; do not repeat it in chat afterwards. Never commit the `.sellerinfra` folder.
- When something is broken, investigate with the tools below before answering. One correct instruction beats three guesses.

Word mapping for replies:

| Inside the engine  | Say to the user                          |
| ------------------ | ---------------------------------------- |
| job, run, Workflow | report, sync attempt                     |
| backfill           | first full download of history           |
| refresh            | nightly update                           |
| partition, window  | days                                     |
| blocked            | paused, needs your attention             |
| needs_reauth       | Amazon needs you to approve access again |
| license invalid    | your Sellerinfra license is not active   |
| D1, R2, KV, Worker | your cloud account                       |

## What this is

One engine per customer, deployed into the customer's own Cloudflare account. It downloads Amazon Ads and Seller reports on a schedule, keeps every raw report, stores typed rows in a database in that account, and answers read-only SQL. Clair only brokers the Amazon login and hourly access tokens under a license key; it never sees the data.

Repository layout:

- `src/` the engine. `registry/` defines every report, `control/` decides what runs, `workflows/` runs it, `load/` parses and publishes, `query/` serves SQL, `api/` the admin HTTP API, `mcp/` the MCP server.
- `scripts/` the installer (`deploy.ts`), status (`status.ts`), removal (`destroy.ts`).
- `migrations/` the database schema. `docs/` deeper references: `deploy.md`, `jobs.md`, `validation.md`, `clair-auth.md`.
- `.sellerinfra/installations/<name>/` private state of each install. `result.json` has the engine URL, `secrets.json` the admin key and the access key, `wrangler.json` the cloud resource IDs. Default install name is `sellerinfra`.

## Commands

Run these from the repository root.

| Command                                                 | What it does                                                                                                                                                   | Who runs it                                                                                                                                        |
| ------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| `bash scripts/deploy.sh`                                | Set up or update after code changes. Opens the browser for Cloudflare sign-in, then opens the setup page signed in. Safe to repeat; finished steps are reused. | The user, in their own terminal, whenever a browser approval or a prompt is needed. The agent may run `npm run deploy` when no prompt is expected. |
| `npm run status`                                        | One line per report with its state, how many days are done, and when it runs next. Add `-- --name other-install` for another install.                          | The agent, whenever the user asks how the sync is going.                                                                                           |
| `npm run destroy -- --yes`                              | Deletes everything the install created in the cloud and the local state folder. All downloaded data is lost.                                                   | The agent, only when the user explicitly asks to remove or reset the install. Confirm first.                                                       |
| `npm run typecheck && npm test && npm run test:workers` | Checks and tests the code.                                                                                                                                     | The agent, before any deploy that follows a code change.                                                                                           |

Setup needs Workers Paid and R2 enabled on the Cloudflare account. If they are missing, the installer opens the right page and waits. The user needs a Sellerinfra license key from Clair; the installer asks for it once and remembers it.

## The setup page

The engine serves a setup page at its own address. It is where the user connects or reconnects Amazon and checks on the sync without a terminal.

- Views: Accounts, the home page (each account's sync state, connect or reconnect Amazon), Data (each report and its next update), Memory (the account notes, rendered), Changes (what Claude proposed on Amazon, to approve or undo, and the safety limits), Integrations (outside services such as Keepa and Jungle Scout; the user pastes their key there, never in chat), Team (email login for teammates).
- Sign-in is a one-time link, valid 15 minutes, that opens a 30-day session. Get one with the MCP tool `setup_page_link` (optional `page`: accounts, connect, data, changes, memory, integrations, team), or with the admin key: `POST /api/signin-link?to=connect`. Give the user the link as is; never print it in shared places.
- Email login is optional. The owner turns it on from the Team page (Zero Trust sign-up once, then a pre-filled Cloudflare key); after that people on the list sign in with an emailed code and need no link. Claude manages the list with `team_list`, `team_add`, `team_remove`. Details in `docs/deploy.md` (Phase 6).
- To connect another Amazon account or reconnect one, send a link with `page: connect` (or `accounts` for a reconnect). The user approves on Amazon's site and picks the profiles on the page.

## Integrations: outside data services

- Each service is one file in `src/integrations/`, listed in `catalog.ts`. The setup page, the stored key and the live calls all come from that entry.
- Claude reads them over MCP: `list_integrations` (what is connected, which calls are allowed, cost notes) and `integration_call` (one live call; the engine adds the key). Prefer stored data first; live calls can spend the user's credits on that service.
- When the user asks to add a service that isn't listed ("Add Helium 10 to my integrations"), follow `docs/integrations.md` start to finish (Claude Code also has it as the `add-integration` skill). Check the service's API docs first: API keys are supported, OAuth-only or no public API is not, and you say so in one plain sentence.

## Changes on Amazon

Claude can change ads (Sponsored Products: bids, budgets, pausing, negatives, new keywords and targets, whole new campaigns) and Seller Central listings (price, merchant-fulfilled stock, title, bullets, description). `docs/changes.md` has the details.

- Never change anything on your own. Explain the plan, and once the user agrees, put it in one set with `propose_changes`. Give the user the approve link it returns: "Open this link to review and approve."
- The user approves on the setup page under Changes. `apply_changes` works only when they switched on chat approval there, and only after a clear yes to that exact set.
- Proposals must fit the safety limits on the setup page. If a change is too big, make smaller steps or tell the user they can raise the limit.
- After applying, read `get_changes`: tell the user what failed or was skipped in plain words, log the change with `memory_log`, and offer `undo_changes` if something went wrong.
- The profile's rules come first. Never propose something the profile forbids, and keep the 30-click floor for negatives.

## Seller skills

`sellerinfra-skills/skills/` holds 39 playbooks (wasted spend, bid review, building ads campaigns, title optimisation, market research, launch checks and more), one folder per skill, packaged as the Claude plugin `sellerinfra-skills`. `docs/skills.md` says how to install them in the user's app (Claude Code, Claude Desktop, claude.ai, Codex), which skills are ready on synced data, and how to edit them.

- Install them during setup, and again when the user asks to update their skills.
- When the user asks for one of these jobs, use the matching skill. If the app has no skills, read its `SKILL.md` from the repo and follow it.
- A skill marked "Not ready yet" needs data that is not synced. Say so in one sentence and offer what its section suggests.
- Shared rules live in `sellerinfra-skills/shared-rules.md`; run `npm run skills` after editing them.

## After setup: connect the user's AI app

Most buyers do not use Claude Code. Their AI app reaches the data only through the engine's MCP server, so connecting it is part of setup, not an extra.

- Access is one key. Setup generates it, stores it as `MCP_ACCESS_KEY` in `secrets.json` of the install folder, and prints it last together with the server address (`<engine url>/mcp`). `npm run status` repeats the address.
- Setup registers the server in Claude Code by itself when the `claude` command is installed (`claude mcp add --scope user --transport http sellerinfra <address> --header "Authorization: Bearer <key>"`). A running Claude Code session sees it after a restart or `/mcp`.
- Any other app that accepts a header: send `Authorization: Bearer <key>`. Cursor: an entry in `.cursor/mcp.json` with `{"url":"<address>","headers":{"Authorization":"Bearer <key>"}}`. Apps that only offer a browser login (ChatGPT, Claude Desktop): add the address, and when the login page opens paste the key into its single field.
- Once connected, prefer the MCP tools (`sync_status`, `list_tables`, `describe_table`, `query`, `list_accounts`) over the HTTP API. They run the same code, and `sync_status` already returns plain-language lines that can be repeated to the user.

## Account memory

Each account has its own memory, stored as Markdown files in the install's R2 bucket under `memory/<account id>/`:

- `profile.md`: what the user tells you. Sections Business (what they sell, main goal), Targets (ACoS, TACoS, ROAS), Costs (COGS, monthly ad budget), Priorities (hero products, sale seasons), Preferences (rules, things never to do), Notes. Rewrite it whole when the user states something new; never drop what is there.
- `account.md`: what you learn from the data. Sections At a glance (marketplaces, last-30-day spend, ad sales, ACoS, TACoS, orders), Products, Advertising (setup, what works, what doesn't), Open issues, Tried so far, and an `Updated:` date.
- `log/YYYY-MM-DD.md`: one file per day in the account's timezone. Every analysis or recommended action adds a 2 to 5 line entry: what was checked, the key numbers, what was recommended or decided.

### First action once data has synced: the profile

When an account has synced data and `profile.md` does not exist (`memory_read` returns `profileSaved: false` and a `nextStep`), setting up the profile comes before any analysis, whatever the user asked. If their question is quick, answer it briefly first, then start.

1. Say you have a few questions so your advice fits their business.
2. Ask two or three at a time, in plain words, in this order:
   - what they sell, and their main goal right now: growth, profit, or a launch;
   - their ACoS or TACoS target, or the margin they need;
   - product cost as a share of the selling price;
   - monthly ad budget;
   - hero products that matter most;
   - sale seasons or big events;
   - anything you must never do (pause a product, cut a brand term, go over a budget).
3. Suggest answers from the data where you can: "Your ACoS has been about 30%. Is that your target?"
4. Anything they don't know stays "not set" and uses the default; say so once.
5. Save with `memory_save_profile`, then look at the data and write `account.md` with `memory_save_account`.

### Keeping memory current

- Profile: update it whenever the user states a target, cost, priority or rule.
- Account summary: rewrite it after each analysis that changes the picture, and at least once a week when you work on the account. Set `Updated:` to today. Keep it short: what someone needs before touching the account.
- Log: one short entry per analysis or action.

MCP tools: `memory_read` (profile, account summary, last 14 days of log, and `nextStep`), `memory_history` (log between two dates), `memory_log` (append to today), `memory_save_profile` (replace the profile), `memory_save_account` (replace the account summary). Read memory before analysing an account, apply its targets, and use the log to say what changed since last time. Never show the files or their paths to the user; say "I've noted that" or "last week we found".

`npm run destroy` deletes the bucket, so it deletes memory too.

## Checking the sync

Run `npm run status`. Each report shows one of:

- `idle`: up to date, waiting for its next scheduled time. Daily reports update at 2 am in the account's local time; weekly ones on Monday.
- `queued`: due, waiting for a free slot. At most four reports download at once per account. Normal during the first full download.
- `running: …`: in progress. "waiting for Amazon to build the report" can take anywhere from minutes to an hour. That is Amazon, not us.
- `failed: <code>`: the last attempt failed. The engine retries by itself, twice within minutes and then at the next scheduled time. Tell the user nothing is needed unless the same report keeps failing for a day.
- `blocked: <reason>`: paused until something changes. This is the only state that needs action. See the situations below.
- `disabled`: turned off. `ext_product_details` is off unless a Keepa key is configured; that is expected. The user adds one on the setup page under Integrations (send a `setup_page_link` with `page: integrations`).

`windows=` counts the days already downloaded for that report. The first full download covers 60 to 95 days of history depending on the report, takes several hours, and the row-heavy reports (SP target, search term, advertised product) finish last because they download ten days at a time. Rows for the most recent two weeks keep changing as Amazon attributes sales to earlier clicks; the nightly update re-downloads the last 30 days to catch that.

More detail than the status line: `GET /api/sync/status?accountId=…` on the engine URL with the admin key returns every report and every day with its state and when it was downloaded.

## Situations and what to tell the user

Lead with the instruction. Give the reason only if asked.

| What you see                                                             | What to do                                                                                                                                                              | What to tell the user                                                                                                                  |
| ------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| `blocked: needs_reauth`, or an account status `needs_reauth`             | Nothing to fix in code.                                                                                                                                                 | "Amazon needs you to approve access again. Open this link and click Reconnect." Send a `setup_page_link` with `page: accounts`.        |
| `blocked: license_invalid` or "license is not active"                    | Nothing to fix in code.                                                                                                                                                 | "Your Sellerinfra license is not active. Contact Clair, then run `bash scripts/deploy.sh` again."                                      |
| `blocked: access_denied` or `authorization_failed` on one report         | Check whether the account type actually has that report (for example vendor reports on a seller account).                                                               | "Amazon does not give this account access to one of the reports. The rest keeps syncing."                                              |
| `blocked: decode_limit` or another `blocked` reason you do not recognise | Investigate with the diagnostics below. Fix the code if needed, deploy, then re-enable the report with `PATCH /api/accounts/:id/jobs/:job` and body `{"enabled":true}`. | "One report needs a fix on our side. I am on it; nothing for you to do."                                                               |
| `failed:` repeating for more than a day                                  | Investigate. `amazon_failed` with status 429 means Amazon is throttling; it clears on its own.                                                                          | "Amazon is slow to hand over one report. It keeps retrying by itself."                                                                 |
| Setup stops at Cloudflare plan or R2                                     | Nothing to fix in code.                                                                                                                                                 | "Your cloud account needs the paid Workers plan and R2 turned on. The setup opened the page; enable it there and the setup continues." |
| Setup says the Worker or resources already exist                         | The install folder is missing or belongs to another machine.                                                                                                            | "Restore the private install folder from your backup, or tell me if this is a fresh start and I will remove the old install first."    |
| Data looks stale or has a gap                                            | Query `source_freshness` for that report and date. A day marked `unavailable` is older than Amazon allows and cannot be fetched.                                        | "Amazon no longer provides that period. Everything from <date> onward is there."                                                       |
| User wants a reset                                                       | Confirm, then `npm run destroy -- --yes`, then they run `bash scripts/deploy.sh`.                                                                                       | "This deletes all downloaded data and starts over. Shall I go ahead?"                                                                  |

Never tell the user to edit files, read logs, or run anything other than `bash scripts/deploy.sh`.

## Reading the data

Everything is read through the engine's MCP server or, for an agent working inside this repo, its HTTP API. Both run the same read-only SQL in SQLite dialect. Use MCP when it is connected.

- Engine URL: `url` in `.sellerinfra/installations/<name>/result.json`. Admin key: `ADMIN_API_KEY` in `secrets.json` of the same folder. Send `Authorization: Bearer <key>`.
- `POST /api/query` with body `{"sql":"…"}`. One SELECT only. Limits: 1,000 rows, 2 MiB, 30 seconds. The response carries `rows`, `truncated`, and `freshness`, which says how old each source is. Mention the data age when it matters.
- `GET /api/tables` lists tables and views; `GET /api/tables/describe?table=ads_daily` shows columns and rules.
- MCP: `<engine url>/mcp` with `Authorization: Bearer <MCP_ACCESS_KEY>`. Tools: `list_accounts`, `list_tables`, `describe_table`, `query`, `sync_status`, `setup_page_link`, `list_integrations`, `integration_call`, the change tools (`propose_changes`, `list_changes`, `get_changes`, `apply_changes`, `undo_changes`, `discard_changes`), the team tools (`team_list`, `team_add`, `team_remove`), and the five memory tools.

Start from the views, not the raw tables:

| View               | One row is                                                                                                                  |
| ------------------ | --------------------------------------------------------------------------------------------------------------------------- |
| `accounts`         | one connected Amazon account: id, kind (ads, seller, vendor), marketplace, currency, timezone, business label               |
| `ads_daily`        | one account, day, ad product (SP, SB, SD) and campaign, from campaign reports only; the only safe source for total ad spend |
| `sales_daily`      | one account, day, parent and child ASIN from Seller sales and traffic                                                       |
| `orders_pnl`       | one order and SKU with revenue, fees, and net; `pending_changes` means it is being rebuilt                                  |
| `sync_status`      | one report per account with its state                                                                                       |
| `source_freshness` | one downloaded day per report, with when it was captured                                                                    |

Raw report tables are named after the report, for example `ads_sp_campaign`, `ads_sp_search_term`, `sp_orders`. `docs/jobs.md` lists all 26 with their keys. Tables whose names start with `control_` or `staging_` are private and cannot be queried.

Rules that keep answers correct:

- Always filter by `account_id` or `business_key`. One install can hold several accounts and marketplaces.
- Never add money across currencies, and never add spend from different report grains (campaign, placement, target, search term overlap). Use `ads_daily` for spend totals.
- IDs are text. Money is a plain number in the account's currency. Dates are `YYYY-MM-DD` in the account's timezone.
- Check `source_freshness` before concluding "no sales" for a day; a missing or `unavailable` day is a gap, not zero.
- The last 14 days are still settling. Say so when comparing recent days.

## Diagnostics for the agent

Use these to find out what is wrong before answering the user. None of this is for the user to see.

- Engine logs, live: `npx wrangler tail --config .sellerinfra/installations/<name>/wrangler.json`. Every cron tick logs `cron.failed` with the error text if something in the scheduler broke.
- A specific sync attempt: `npx wrangler workflows instances describe <name>-report-run <run id> --config …/wrangler.json`. Run ids are in `GET /api/sync/status` (`active_run_id`) or the `control_runs` table.
- Private tables (runs, sources, state): `npx wrangler d1 execute DB --remote --config …/wrangler.json --command "SELECT …"`. Read only. Change state through the API, not by hand.
- Force a sync: `POST /api/sync/run` with `{"accountId":"…","jobs":["ads_sp_campaign"],"mode":"sync"}` and an `Idempotency-Key` header. Retry a failed attempt: `POST /api/sync/runs/<run id>/retry`. Re-enable a blocked report: `PATCH /api/accounts/<id>/jobs/<job>` with `{"enabled":true}`. Every write needs a fresh `Idempotency-Key`.
- Cloud resource IDs: `wrangler.json` in the install folder. Database size: `npx wrangler d1 list --config …/wrangler.json`. One database holds at most 10 GB.

## Changing the code

- Run the three checks before deploying. The Workers tests run the real engine against a local database; they are the ones that catch SQL mistakes.
- Deploy with `npm run deploy` when Amazon is already connected. Running sync attempts keep the version they started on, so deploying during a download is safe.
- Report definitions live in `src/registry/`. After changing one, run `npm run schema` and `npm run catalog` so the migration and `docs/jobs.md` match.
- A new migration file goes in `migrations/`; the installer applies it on the next deploy.
