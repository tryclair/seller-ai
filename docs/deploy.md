# Deploy Sellerinfra

## Purpose

Run one script. Sign in to Cloudflare in the browser. Enter the license key
once. Connect Amazon on the setup page the script opens.

## Why

Keep one repo. Keep each install in the customer's own Cloudflare
account, database included. Keep finished steps when a later step fails.

## Architecture

- `scripts/deploy.sh`: install Node packages and run setup.
- `scripts/deploy.ts`: run the steps in order.
- `scripts/lib/cloudflare-auth.ts`: reuse or renew Wrangler's saved login.
- `scripts/lib/browser-setup.ts`: keep the install state and the license key.
- `src/ui/` and `ui/`: the setup page served by the engine. Amazon consent runs
  from there through Clair (`src/ui/connect.ts`).
- `scripts/lib/deploy.ts`: create cloud resources, apply D1 migrations, and deploy.
- `scripts/lib/resume.ts`: reuse a healthy deploy when code and settings match.
- Clair: run Amazon consent with its app and exchange refresh tokens hourly.

The license key identifies the buyer to Clair. It goes to the Worker as a secret so
the engine can exchange its own refresh tokens for access tokens. Clair stores only
the key's hash and never sees the engine's data or the refresh tokens.

## Flow

1. Open Cloudflare if there is no saved login. Choose an account if needed.
2. Ask for the license key when `SELLERINFRA_LICENSE` is not set.
3. Create or reuse R2, two KV stores, and one D1 database. Apply the D1
   migrations with Wrangler. Deploy the Worker, Workflow, and minute cron. Check
   the accounts API and a read-only SQL query.
4. Register the MCP server in Claude Code when it is installed, and print the
   address and access key with an instruction for any AI assistant running the
   setup to register it in the user's AI app.
5. Mint a one-time sign-in link for the setup page, open it in the browser when
   the terminal is interactive, and print it. On the page the user connects
   Amazon: choose Advertising, Seller Central, or Vendor Central and a
   marketplace, approve access on Amazon's site, and pick the profiles. The
   engine stores the refresh token encrypted and its jobs become due.
6. Install the seller skills in the user's AI app. The installer prints this as
   the last instruction to the AI assistant running setup; `docs/skills.md` has
   the steps for Claude Code, Claude Desktop, claude.ai and Codex.

## Plan of Action

### Phase 1: Storage

The engine stores everything in the buyer's Cloudflare account: a D1 database
named `<worker>-db` for job state and report rows, an R2 bucket for raw files,
and two KV stores. Setup creates them. Nothing runs outside Cloudflare.

D1 on Workers Paid includes 5 GB of storage and caps one database at 10 GB. A
large account can reach several GB a year, so watch the size in the Cloudflare
dashboard.

### Phase 2: Run setup

Use Node 22.12+. Cloudflare needs Workers Paid and R2. If
either is missing, setup opens the right page for the account and continues once
you have enabled it.

```bash
bash scripts/deploy.sh
```

For a second engine:

```bash
bash scripts/deploy.sh --name another-store
```

A license key comes from a broker that holds the Amazon app secrets: Clair's, or
your own. See [the license broker](clair-auth.md). With your own Amazon apps, set
`LWA_CLIENT_ID` and `LWA_CLIENT_SECRET` instead and no broker is used.

### Phase 3: Keep state

Browser setup saves `.sellerinfra/installations/<worker-name>/`.

| File                  | Use                                                                       |
| --------------------- | ------------------------------------------------------------------------- |
| `install.json`        | Install ID, selected cloud account, license key, and finished deploy hash |
| `secrets.json`        | Stable engine encryption key, admin key, and MCP access key               |
| `worker-secrets.json` | Only the secrets the Worker needs                                         |
| `wrangler.json`       | Resource IDs, including the D1 database, and generated deploy config      |
| `result.json`         | Last successful deploy URLs and paths                                     |

The folder is private (`700`). Secret files are private (`600`). Git ignores it.
Back it up. Never send it to a public repo. Cloudflare's login stays in Wrangler's
credential store. Amazon refresh tokens stay encrypted in your D1 database.

### Phase 4: Retry or update

Run the same command, with the same name and state folder.

- Clair unreachable during Amazon setup: the deploy is kept. Retry later.
- Deploy failed: retry the deploy with the same keys and resources.
- Deploy passed, Amazon missing: check and reuse the deploy, then open the
  setup page to connect Amazon.
- Everything passed: reuse saved access. Check the engine and sync accounts again.
- Code changed: deploy the new code, keeping the same database and keys. New
  migration files are applied before the new Worker goes live.
- Access expired: renew it automatically. Ask for sign-in only if renewal fails.
- Process stopped: the lock is released on exit. After a hard kill, allow ten
  seconds for its stale lock to expire. Do not delete install files.

To delete everything an install created, run `npm run destroy -- --yes` (add
`--name` for another install). It removes the Cloudflare resources from the
generated config and then the install folder.

Locks cover one shared filesystem. Use one deployment queue when several machines
manage the same install. Restore the saved folder before moving to another machine.
Wrangler may ask for login on that new machine.

### Phase 5: Optional server and CI setup

The low-level `deploy(values, options)` function remains non-interactive. It needs
a Cloudflare account and API token. Supply either a license with
`CLAIR_API_URL`, or your own LWA app pair. A local LWA pair skips Clair
entirely. `.env.example` lists the manual inputs.

```ts
import { deploy } from './scripts/deploy';
const result = await deploy(serviceCredentials, {
  name: 'client-123',
  stateDir: '/private/deployments/client-123',
});
```

- `--license KEY`: supply the license key instead of being asked.
- `--check`: validate manual inputs locally. No login or service call.
- `--json`: return one result object. Progress goes to stderr. Use
  `node --import tsx scripts/deploy.ts --json` to avoid npm's banner.
- `--state-dir PATH`: use a fixed private path. Inside the repo it must be under
  `.sellerinfra`. Keep it for every retry.
- `--account ID`: choose the Cloudflare account directly.
- `--login` or `--device-login`: force fresh Cloudflare login.
- `--clair-api-url URL`: use another Clair host. It can change until the install
  is deployed. This is for operators and development tunnels.
- `--env-file PATH`: load a manual environment file.

Legacy manual installs keep their original folder. Pass
`--state-dir .sellerinfra` if that is where their original keys live.

### Phase 6: Optional email login with Cloudflare Access

The owner can let the team sign in to the setup page with an emailed one-time
code instead of sign-in links. It is turned on from the setup page's **Team**
page, not from deploy, because the installer's Cloudflare login cannot manage
Zero Trust. The owner does two things once:

1. Signs up for Cloudflare Zero Trust on the Free plan. Cloudflare offers this
   only in its dashboard, and it includes a payment step even on Free.
2. Makes a Cloudflare key from a pre-filled page (Access apps, policies,
   organizations and identity providers) and pastes it, with their email, into
   the Team page.

The engine then uses the key (stored encrypted in `control_access`) to add the
One-time PIN login, an Access app with a Bypass policy for the paths that have
their own keys (`mcp`, `authorize`, `token`, `register`, `.well-known`, `api`,
`health`), and an Access app for the whole host that allows only the listed
emails. A valid Access login then counts as a setup page session. Sign-in links
keep working. Adding or removing people goes through the Team page or the MCP
tools `team_add` and `team_remove`; removing someone also ends their Access
session. Turning it off deletes both apps and policies.

## What success looks like

- One command and browser approvals complete setup. No database to bring.
- No customer sees an app secret. Refresh tokens live only in their D1 database.
- Retries keep saved connections and do not create duplicate resources or accounts.
- The API and a SQL read pass. Jobs become due and their status can be read.
