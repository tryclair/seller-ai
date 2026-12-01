<div align="center">

# Seller AI

**Your own AI-first seller platform, running on infrastructure you own.**

Open source, by [Clair](https://tryclair.com). Built for Amazon brands, sellers
and agencies.

[![License: AGPL-3.0](https://img.shields.io/badge/license-AGPL--3.0-blue.svg)](LICENSE)
[![Runs on Cloudflare or Docker](https://img.shields.io/badge/runs%20on-Cloudflare%20%7C%20Docker-f38020.svg)](#install-it-for-your-business)
[![Works with Claude](https://img.shields.io/badge/works%20with-Claude%20via%20MCP-d97757.svg)](https://modelcontextprotocol.io/)

[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/tryclair/seller-ai)

[What it is](#what-is-seller-ai) · [How it works](#how-it-works) · [Install](#install-it-for-your-business) · [Technical docs](#technical-documentation) · [Support](#support) · [Contributing](#contributing) · [tryclair.com](https://tryclair.com)

</div>

---

## What is Seller AI?

Seller AI by [Clair](https://tryclair.com) is an open-source tool for deploying
your own AI-first seller platform for your Amazon business. You install it once,
in a cloud account or on a server that belongs to you. From then on it collects
your Amazon advertising, sales and finance data every day, keeps all of it, and
gives an AI assistant such as Claude everything it needs to work on your
business: answer questions, find problems, and propose changes for you to
approve.

Think of it as the analytics and automation layer that seller software
companies sell by subscription, except you own it. Your data stays in your
account, the code is open for you to read and change, and you pay only for the
infrastructure it runs on.

## Who is it for?

- **Amazon brands and sellers** who want AI working on their real numbers, not
  on a dashboard export.
- **Agencies** that run several brands. Each client gets its own install, with
  its own data and its own access.
- **In-house e-commerce teams** that want their Amazon data in a database they
  control, ready for their own reporting.
- **Developers** building tools for Amazon sellers who want a solid data
  foundation instead of starting from scratch.

## Why Seller AI?

**Stop renting access to your own data.** Most seller tools copy your Amazon
data into their cloud and charge every month to show it back to you. When you
stop paying, the history goes with them. With Seller AI, the data lands in your
account and stays there.

**AI is only as good as what it can see.** Asking an AI about your business
works when it can read your full history: every campaign, search term, order,
fee and settlement. Seller AI collects that history and hands it to the
assistant in a form it can use safely.

**You stay in charge.** The assistant can propose bid, budget, keyword and
listing changes, but nothing reaches Amazon until you approve it. Safety limits
are checked first. Every change is logged and can be undone.

**One place instead of five tools.** Advertising, sales, profit, Brand
Analytics and product research data sit side by side, so the answers connect
across them.

**Pay for infrastructure, not seats.** There is no subscription. A typical
install runs on Cloudflare's $5/month plan.

|                       | Typical seller software | Seller AI                        |
| --------------------- | ----------------------- | -------------------------------- |
| Where your data lives | The vendor's cloud      | Your own cloud account           |
| What you pay          | A monthly subscription  | Your infrastructure bill         |
| Your history          | Kept while you pay      | Kept for good                    |
| Raw Amazon reports    | Rarely available        | Every file kept                  |
| Using the data        | Their dashboards        | Ask AI, query it, or build on it |
| Source code           | Closed                  | Open, AGPL-3.0                   |

## How it works

1. **Connect.** You link your Amazon Ads, Seller Central and Vendor Central
   accounts once, through Amazon's own sign-in.
2. **Collect.** On a schedule, Seller AI downloads up to 26 Amazon report
   types, checks them, and adds them to your own database. It fills in past history first, then
   keeps it current. Nothing is ever half-loaded.
3. **Ask.** Your AI assistant connects to your data and answers in plain
   language: "Where am I wasting ad spend?", "Why did sales drop on Tuesday?",
   "Which search terms should I add as keywords?"
4. **Act.** When the assistant suggests a change, it prepares it for you. You
   review and approve it on your setup page, and it is sent to Amazon. You can
   undo it.

```text
  Amazon Ads · Seller Central · Vendor Central
                    │
                    │  up to 26 reports, on a schedule
                    ▼
  ┌───────────────────────────────────────────┐
  │   Your cloud account                      │
  │   database · raw report archive · jobs    │
  └───────────────────────────────────────────┘
                    │
                    │  your data, read safely
                    ▼
  Claude  ── answers · playbooks · changes you approve
```

## What you get

**A complete Amazon data foundation**

- Sponsored Products, Sponsored Brands and Sponsored Display: campaigns,
  placements, targets, search terms and advertised products.
- Seller Central: orders with fees and profit, settlements, listings, sales
  and traffic by product.
- Brand Analytics search terms, catalog performance and Search Query
  Performance.
- Vendor Central sales and traffic.
- Up to two years of order history, four for vendors. Every raw report is kept,
  so your tables can be rebuilt without asking Amazon again.

**An AI assistant that knows your business**

- Works with Claude (desktop, web or Claude Code) and any app that supports MCP.
- 39 ready-made playbooks. 16 work on synced data today, such as wasted spend
  hunt, bid and budget review, search term harvesting and TACoS analysis. 15
  more work with Keepa, Jungle Scout or something you paste in. The rest wait
  for data that is not synced yet. See [the skills guide](docs/skills.md).
- Memory for each account: your goals, targets and rules, plus what the
  assistant has learned, so its advice fits your business.

**Control and safety**

- Changes on Amazon only after your approval, within limits you set, with a
  full history and undo.
- A setup page to connect accounts, watch the sync, approve changes and invite
  teammates.
- Optional Keepa and Jungle Scout integrations, with a simple pattern for
  adding more.

## Install it for your business

Pick one of three ways. All three run the same engine.

| Way                                                       | Runs on                     | You need                |
| --------------------------------------------------------- | --------------------------- | ----------------------- |
| [Deploy to Cloudflare](#deploy-to-cloudflare-no-terminal) | Your Cloudflare account     | A browser. No terminal. |
| [Command line](#option-a-with-a-license-key-easiest)      | Your Cloudflare account     | Node.js and a terminal  |
| [Docker](#docker-any-server)                              | Any server or your computer | Docker                  |

### Deploy to Cloudflare (no terminal)

[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/tryclair/seller-ai)

1. Turn on Workers Paid and R2 in your Cloudflare account first (see the table
   below).
2. Click the button. Cloudflare copies this repo into your GitHub account and
   creates the database, file storage and caches.
3. The form asks for one value: `OWNER_PASSWORD`. Pick a password and click
   Deploy. The install keys are made for you.
4. Open your Worker's address and sign in with that password.
5. Open **Settings**, paste your license key, then **Accounts**, then
   **Connect Amazon**.

To update later, click "Sync fork" on your copy of the repo in GitHub. The push
redeploys and keeps your keys and data.

### Docker (any server)

```bash
git clone https://github.com/tryclair/seller-ai.git
cd seller-ai
echo "OWNER_PASSWORD=pick-a-password" > .env
docker compose up -d
```

Open http://localhost:8787 and sign in with that password, then do step 5
above. Without Docker, `npm ci && npm run build:ui && npm run build:node
&& npm run node:keys && OWNER_PASSWORD=... npm start` runs the same thing. See
[self-hosting](docs/self-host.md) for backups, updates and a public address.

### Command line (Cloudflare)

```bash
git clone https://github.com/tryclair/seller-ai.git
cd seller-ai
bash scripts/deploy.sh
```

With a license key, that is the whole install. The steps below explain what you
need first and what each step asks of you. Prefer not to use a terminal? Open
Claude Code in this folder and say "set this up for me". It follows
[AGENTS.md](AGENTS.md) and only asks you to click.

### Before you start

| You need                    | Why                                                                                                                        |
| --------------------------- | -------------------------------------------------------------------------------------------------------------------------- |
| A Cloudflare account        | Everything runs there, in your account. [Sign up free](https://dash.cloudflare.com/sign-up).                               |
| Workers Paid ($5/month)     | Parsing a large report needs more CPU time than the free plan allows. Includes 5 GB of database storage.                   |
| R2 turned on                | Stores the raw reports. Cloudflare asks for a payment method to turn it on. Small installs stay inside the free allowance. |
| Node.js 22.12 or newer      | Runs the setup script on your computer. Check with `node --version`.                                                       |
| A terminal that runs `bash` | macOS, Linux, or WSL on Windows.                                                                                           |
| A way to connect Amazon     | Either a license key (option A) or your own Amazon developer apps (option B).                                              |

If Workers Paid or R2 is missing, setup opens the right Cloudflare page and
waits. You don't have to set them up first.

### Option A: with a license key (easiest)

A license key lets setup use Clair's approved Amazon apps. You sign in to Amazon
in the browser and never handle app secrets. Clair never sees your data.

Don't have one? Email [dhiraj@tryclair.com](mailto:dhiraj@tryclair.com) with
your business name and the Amazon marketplaces you sell in. You can deploy first
and paste the key on the **Settings** page when it arrives.

1. **Get the code and start setup.**

   ```bash
   git clone https://github.com/tryclair/seller-ai.git
   cd seller-ai
   bash scripts/deploy.sh
   ```

   It installs what it needs, then starts asking questions.

2. **Sign in to Cloudflare.** Your browser opens. Sign in and click Allow. If you
   have several Cloudflare accounts, setup lists them. Run it again with
   `--account <account ID>`.
3. **Paste your license key.** It starts with `si_`. Setup remembers it.
4. **Wait a few minutes.** Setup creates the database, file storage, the Worker,
   the job runner and the one-minute timer in your account. Then it checks the
   API and a database read.
5. **Connect Amazon.** Setup opens your setup page, already signed in. Click
   Connect Amazon, choose Advertising, Seller Central or Vendor Central and a
   marketplace, approve on Amazon's site, and pick the accounts to add. Repeat
   for each account type you have.
6. **Connect your AI app.** Setup prints a server address and an access key last.
   If Claude Code is installed, setup has already connected it: restart it or run
   `/mcp`. For other apps, see [Connect your AI app](#connect-your-ai-app).
7. **Install the seller skills.** Follow [the skills guide](docs/skills.md) for
   your app. In Claude Code it is two commands.
8. **Wait for the first sync.** Reports start downloading right away. The first
   full download takes a few hours. Check progress on the setup page, or with
   `npm run status`.

### Option B: with your own Amazon apps (no license)

Use this if you have, or want to register, your own Amazon developer apps.
Nothing goes through Clair. You can use your own app for one kind of account
(for example ads) and the license for the rest.

1. **Deploy** any of the ways above. No license is needed.
2. **Open Settings → "Your own Amazon apps".** It shows the return
   address to allow on your apps.
   - **Amazon Ads API app:** in the Amazon Developer Console, add the return
     address to your Login with Amazon security profile's Allowed Return URLs.
     Paste its client ID and secret.
   - **Selling Partner API app** (Seller or Vendor Central): in Seller Central's
     Develop Apps, set the app's OAuth redirect URI to the return address. Paste
     the app ID and the LWA client ID and secret. Tick "not listed on the
     Appstore" for a draft or private app.
3. **Accounts → Connect Amazon.** You approve your own app on Amazon's site and
   pick the accounts to sync. Already have a refresh token, for example from
   self-authorizing a private SP-API app? Choose "Paste it instead" on the same
   page.

Amazon needs an `https://` return address. Cloudflare installs have one. For
Docker on a server, put it behind https (see [self-hosting](docs/self-host.md))
or use the paste-a-token route. Each account keeps its own copy of the app keys,
so its tokens are refreshed directly with Amazon.

You can still set `LWA_CLIENT_ID` and `LWA_CLIENT_SECRET` at deploy and add
accounts through the API. See [Add an account](#add-an-account). Or run your own
broker. See [the license broker](docs/clair-auth.md).

### Connect your AI app

Your AI app reaches your data through the engine's MCP server, at
`<your engine address>/mcp`. Setup prints the address and the access key at the
end. `npm run status` shows the address again. The key is `MCP_ACCESS_KEY` in
your install folder's `secrets.json`.

| App                         | How                                                                                                                                   |
| --------------------------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| Claude Code                 | Done by setup. Otherwise: `claude mcp add --scope user --transport http sellerinfra <address> --header "Authorization: Bearer <key>"` |
| Claude Desktop or claude.ai | Add a custom connector with the address. When its sign-in page opens, paste the access key.                                           |
| Cursor                      | In `.cursor/mcp.json`: `{"url":"<address>","headers":{"Authorization":"Bearer <key>"}}`                                               |
| Anything else               | Send the header `Authorization: Bearer <key>`, or paste the key on the sign-in page.                                                  |

### If something goes wrong

**Run the same command again.** Setup keeps finished steps, reuses saved logins,
and skips the deploy when nothing changed.

| What you see                                                                    | What to do                                                                                                           |
| ------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------- |
| Workers Paid or R2 is not enabled                                               | Setup opens the page. Turn it on there, then let setup carry on.                                                     |
| Deploy button build fails with "CPU limits are not supported for the Free plan" | Turn on Workers Paid (and R2) for the account, then click **Retry build** on the failed build.                       |
| Several Cloudflare accounts                                                     | Run again with `--account <account ID>`.                                                                             |
| "The license key looks wrong"                                                   | It starts with `si_` and has 46 characters. Paste it again.                                                          |
| "License is not active"                                                         | Contact whoever issued the key, then run setup again.                                                                |
| The setup page link expired                                                     | Links work once, for 15 minutes. Ask Claude for a new one (`setup_page_link`), or run setup again.                   |
| "This Worker already exists"                                                    | The install folder is missing. Restore `.sellerinfra/installations/<name>/` from your backup, or use a new `--name`. |

### Keep your install folder safe

`.sellerinfra/installations/sellerinfra/` holds your license key, admin key,
MCP access key and the key that encrypts your Amazon tokens. Git ignores it.
Back it up. Without it you can't update the install, and the stored Amazon
tokens can't be read.

### Update, add a store, or remove

- **Update to a new version:** `git pull`, then `bash scripts/deploy.sh`. Only
  changed code is deployed. Database changes are applied for you.
- **Another store in the same Cloudflare account:**
  `bash scripts/deploy.sh --name another-store`.
- **Remove an install:** `npm run destroy -- --yes`. This deletes the Worker,
  database, file storage and the install folder. All data in that install is
  lost.

See [deploy details](docs/deploy.md) for server and CI deploys.

## Technical documentation

Seller AI is a TypeScript application with two hosts that run the same code:

| Needs           | On Cloudflare | On Node or Docker              |
| --------------- | ------------- | ------------------------------ |
| Data, job state | D1 (SQLite)   | A SQLite file (`node:sqlite`)  |
| Raw reports     | R2            | A folder                       |
| Token cache     | KV            | A table                        |
| Long report run | Workflows     | A runner on SQLite with leases |
| Minute timer    | Cron trigger  | A timer in the process         |

The domain code only sees small interfaces in `src/platform/types.ts`.
Everything runs in your own account or server. There is no shared service
holding your data.

Engine rules:

- Each account and report job has one owner at a time.
- Each job fills its own missing dates, then keeps them fresh.
- A run can sleep while Amazon builds a report, and keeps its work if it fails.
- A report is checked in full and published at once. Readers never see part of
  a report.
- Raw files are saved before parsing and never changed.

### Code layout

```text
src/
  registry/    One file for each of the 26 report jobs
  planner/     Pick missing dates and refresh windows
  control/     Claim jobs, cap work, retry starts, check stopped runs
  workflows/   Run the saved plan in durable steps
  amazon/      Ads, SP-API, and Keepa calls
  auth/        Encrypted refresh tokens and MCP access
  load/        Save files, parse chunks, stage rows, publish
  marts/       Rebuild orders and fees from changed source rows
  query/       Safe SQL, table lists, field types, and freshness
  api/         Account setup, status, sync, retry, and replay
  integrations/  Outside services (Keepa, Jungle Scout), one file each
  ui/          The setup page's server side
  platform/    Host interfaces, and the Node versions in platform/node
  app.ts       Request and timer handlers shared by both hosts
  index.ts     Cloudflare host; node.ts is the Node host
web/           The setup page: React, Tailwind and shadcn/ui, built by Vite into ui/
migrations/    D1 tables and read views
sellerinfra-skills/  39 seller playbooks, one folder each, as a Claude plugin (docs/skills.md)
scripts/       Setup, schema generation, job catalog, and status
test/          Unit tests; engine tests run in workerd and on Node; Node host tests
```

### Report job flow

```mermaid
flowchart LR
  A[One cron: each minute] --> B[Find due jobs]
  B --> C[Claim account and job]
  C --> D[Start one Workflow]
  D --> E[Ask Amazon for a report]
  E --> F[Sleep and check]
  F --> G[Save all files in R2]
  G --> H[Parse and stage chunks]
  H --> I[Check and publish in one commit]
  I --> J[Read views and MCP]
  I --> K[Rebuild dirty order totals]
```

- Dates use `start` included and `end` excluded.
- The job file sets its history, lag, window, key, and write rule.
- A finished backfill makes its next missing window due at once.
- Once caught up, daily jobs run at 02:00 in source time.
- Weekly jobs run on Monday at 03:00 in source time.
- Keepa refreshes fixed ASIN inputs after seven days. It is optional: add a
  Keepa key on the setup page's Integrations view to turn it on. A
  `KEEPA_API_KEY` set at install also works; a key saved on the page wins.
- Vendor reports use PST. Ads use the profile's source timezone.

See [the job list](docs/jobs.md) for all 26 contracts.

### Development

#### Check the code

Use Node 22.12 or newer. Nothing else needs to be installed.

```bash
npm ci
npm run typecheck
npm test
npm run test:workers
npm run test:node
npm run build
```

`npm test` runs the Node unit tests. `npm run test:workers` builds the Worker
bundle and runs the engine and runtime tests inside workerd with local D1, R2,
KV, and Workflows. `npm run test:node` runs the same engine tests on the Node
host, plus its own tests: SQL, files, token cache, runner, and a full report
run that is stopped and restarted midway. Migrations are applied to a fresh
database for each test file. Amazon calls use fixed test responses.
`npm run check` runs all of them.

For local development, use `.dev.vars.example` and `npm run dev`.

#### The setup page

The setup page lives on the engine itself, at its root address. Its
views: Accounts, the home page (each account's sync state; connect or
reconnect Amazon), Data (every report and its next update), Changes (what
Claude proposed on Amazon, to approve or undo), Memory (Claude's
account notes, rendered as written), and Integrations (outside services such
as Keepa and Jungle Scout, each with its key stored encrypted), and Team (email
login for teammates). Claude can call a
connected service live through the MCP tool `integration_call`, and can add a new
service by following `docs/integrations.md`. It signs in with a
one-time link that is valid for 15 minutes and opens a 30-day session. Get a new
link from the installer, from the MCP tool `setup_page_link`, or with the admin
key through `POST /api/signin-link?to=accounts|connect|data|memory|integrations`.

#### Add an account

With a license, the setup page connects Amazon accounts through Clair and stores
their refresh tokens in your D1 database. The direct token API below is for installs that use their own
Amazon app, or for scripts.

Set `ENGINE_URL` and `ADMIN_API_KEY` in your shell.
Use a fresh idempotency key for each new write request.

```bash
curl "$ENGINE_URL/api/accounts" \
  -H "Authorization: Bearer $ADMIN_API_KEY" \
  -H 'Idempotency-Key: add-us-ads-1' \
  -H 'Content-Type: application/json' \
  --data @account.json
```

Private `account.json` input:

```json
{
  "kind": "ads",
  "amazonId": "YOUR_PROFILE_ID",
  "country": "US",
  "businessKey": "my-business",
  "name": "US ads",
  "refreshToken": "YOUR_REFRESH_TOKEN"
}
```

Use `seller` or `vendor` for other account types.
Each seller or vendor marketplace is a separate account row.
Seller intake checks marketplace access. Vendor intake checks the LWA token;
the report call then checks Vendor Analytics access.
Optional `lwaClientId` and `lwaClientSecret` must be supplied together.

#### Read and manage jobs

All `/api/*` routes need the admin bearer key.
All writes also need `Idempotency-Key`.

| Method | Path                                   | Use                               |
| ------ | -------------------------------------- | --------------------------------- |
| GET    | `/api/accounts`                        | Safe account fields               |
| POST   | `/api/accounts`                        | Add an account                    |
| PUT    | `/api/accounts/:id/token`              | Replace a token                   |
| PATCH  | `/api/accounts/:id`                    | Pause, resume, or change labels   |
| PATCH  | `/api/accounts/:id/jobs/:job`          | Enable or disable a checked job   |
| POST   | `/api/sync/run`                        | Queue selected jobs               |
| GET    | `/api/requests/:id`                    | Check durable request dispatch    |
| GET    | `/api/sync/status?accountId=…`         | Job state, coverage, and gaps     |
| POST   | `/api/sync/runs/:id/retry`             | Retry failed, retryable work      |
| POST   | `/api/sync/replay`                     | Replay accepted archive manifests |
| GET    | `/api/tables`                          | List tables and views             |
| GET    | `/api/tables/describe?table=ads_daily` | Show fields                       |
| POST   | `/api/query`                           | Run one read-only SELECT          |
| GET    | `/api/archives?job=ads_sp_campaign`    | List accepted archives            |

Sync body:

```json
{ "accountId": "acct_…", "jobs": ["ads_sp_campaign"], "mode": "sync" }
```

Optional `window` uses `{"start":"2026-10-01","end":"2026-10-02"}`.
The range must fit the job's window size.
Repeating the same key and body returns the same work request.
New attempts keep the original dates and source inputs.

SQL body:

```json
{
  "sql": "SELECT business_key, currency_code, sum(spend) AS spend FROM ads_daily GROUP BY business_key, currency_code"
}
```

- SQL is SQLite. Use `ads_daily`, `sales_daily`, and `orders_pnl` first.
- Raw typed report tables are named after their jobs, such as `ads_sp_campaign`.
- Keep currencies separate. Never add spend from several report grains.
- IDs are text and keep their exact value. Money is a plain number.
- SQL has a 30 second limit, 1,000 row limit, and 2 MiB output limit.
- An inner `LIMIT` does not bypass the outer result cap.
- Tables that start with `control_` or `staging_` are private and cannot be queried.
- Each answer includes source and mart age. Check gaps and pending changes.
- P&L is revenue after Amazon fees, before product cost. It is not final profit.
- A missing refund value stays `NULL`.

Setup ends by printing the MCP address and one access key, and registers the
server in Claude Code if it is installed. Any other app connects with the header
`Authorization: Bearer <key>`; apps that only offer a browser login ask for the
same key on that page. MCP cannot change report data. It can propose changes on Amazon (ads and listings), which the user approves on the setup page before anything is sent; see `docs/changes.md`. Its other writes are the account memory, kept as Markdown files in your R2 bucket: a profile of the business, goals, targets, costs and rules, which Claude fills in by asking the user once data has synced; an account summary Claude keeps current from the data; and a day-wise log of analyses and actions. Its `sync_status` tool explains
the state of every report in plain words, and `setup_page_link` returns a
sign-in link for the setup page.

#### Replay saved files

Every accepted window keeps its raw report in R2. To load it again without
asking Amazon, list the accepted archives and replay them in source order:

```bash
curl "$ENGINE_URL/api/archives?job=ads_sp_campaign" -H "Authorization: Bearer $ADMIN_API_KEY"
curl "$ENGINE_URL/api/sync/replay" \
  -H "Authorization: Bearer $ADMIN_API_KEY" \
  -H 'Idempotency-Key: replay-sp-campaign-1' \
  -H 'Content-Type: application/json' \
  --data '{"manifests":["windows/acct_…/ads_sp_campaign/run_….json"]}'
```

A replay reuses the saved source files and makes no Amazon calls. It cannot
replace a scope that a newer source version already owns.

### Known limits

- `sp_returns` stays blocked until a real report proves the return-event key.
- `ads_sb_purchased_product` stays blocked until a real report proves its fields.
- Run representative real reports for the other source contracts.
- Measure the largest real Brand Analytics file in deployed Workflows.
- Check setup on a fresh buyer account. Local tests do not prove live credentials.

See [validation and load limits](docs/validation.md) for the exact boundary.

### Guarantees

- Jobs fill their own history and refresh on time.
- A retry cannot add duplicate rows.
- A failed report keeps the last good data.
- Queries show checked data and its age.
- Saved files can rebuild a table without asking Amazon again.

## Roadmap

- **More storage choices for Docker.** Any S3 API for raw files, and remote
  SQLite. See [the spec](specs/301126-portable-engine-one-click-deploy.md).
- **More data.** FBA inventory, return reasons, account health and B2B orders,
  which several playbooks are waiting for.
- **More integrations.** Each outside service is one file. See
  [adding an integration](docs/integrations.md).

## Support

- **Questions, setup help or a license key:** email
  [dhiraj@tryclair.com](mailto:dhiraj@tryclair.com).
- **Bugs and feature requests:** open an
  [issue](https://github.com/tryclair/seller-ai/issues).
- **Security problems:** report them privately. See [SECURITY.md](SECURITY.md).
- **Websites:** [tryclair.com](https://tryclair.com) and
  [ownyouramz.com](https://ownyouramz.com).

## Contributing

Contributions are welcome: new report types, integrations, playbooks, fixes
and docs.

1. Read [AGENTS.md](AGENTS.md), [architecture.md](architecture.md) and
   [CLAUDE.md](CLAUDE.md). They hold the rules the engine depends on.
2. Put each new report in one file under `src/registry`, each outside service
   in one file under `src/integrations`, and each playbook in its own folder
   under `sellerinfra-skills/skills`.
3. Add tests for the change and its failure paths.
4. Run `npm run check` and `npm run format:check` before opening a pull request.
5. Never change a released migration. Add a new one.
6. By opening a pull request you agree that your contribution is licensed under
   the AGPL-3.0, and that Clair may also offer it under other license terms.
   This lets Clair keep a commercial license available for companies that
   cannot use the AGPL.

Please report security problems privately. See [SECURITY.md](SECURITY.md).

## License

Seller AI is released under the
[GNU Affero General Public License v3.0](LICENSE) (AGPL-3.0).

In short: you can use, change and run it for free, including for your own
business. If you change it and let other people use your changed version over
a network, for example as a hosted service for clients, you must offer them
the source code of your changes under the same license. Running it for your
own business and team needs nothing extra.

For a commercial license without these terms, email Clair at
[dhiraj@tryclair.com](mailto:dhiraj@tryclair.com).

Amazon, Amazon Ads, Seller Central and Vendor Central are trademarks of
Amazon.com, Inc. Seller AI is not affiliated with or endorsed by Amazon.
