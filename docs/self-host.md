# Self-hosting with Docker or Node

The same engine as the Cloudflare install, on any server or your own computer.
It keeps everything in one folder: a SQLite database, the raw reports, and the
install keys.

## Install

```bash
git clone https://github.com/tryclair/seller-ai.git
cd seller-ai
echo "OWNER_PASSWORD=pick-a-password" > .env
docker compose up -d
```

Open http://localhost:8787 and sign in with the password. Open **Settings** and
paste your license key, then **Accounts** and **Connect Amazon**. The first
reports start within a minute.

Using your own Amazon apps instead of a license? Add `LWA_CLIENT_ID` and
`LWA_CLIENT_SECRET` to `.env`, then add accounts through the API as described in
the README.

### Without Docker

Node.js 22.13 or newer.

```bash
npm ci
npm run build:ui
npm run build:node
npm run node:keys
OWNER_PASSWORD=pick-a-password npm start
```

`DATA_DIR` sets the data folder (default `./data`), `PORT` the port (default
8787), and `BIND` the address to listen on (default `127.0.0.1`).

## What is in the data folder

| Path           | What                                                                     |
| -------------- | ------------------------------------------------------------------------ |
| `secrets.env`  | The three install keys, mode 0600. Made once, never replaced.            |
| `seller-ai.db` | The database: report tables, views, job state, encrypted Amazon tokens.  |
| `raw/`         | Every raw report Amazon sent, unchanged, plus memory and change records. |

`TOKEN_ENC_KEY` in `secrets.env` encrypts the Amazon tokens in the database.
Keep the two together, and keep a copy of `secrets.env` somewhere safe. Without
it, the saved Amazon connections cannot be read and must be connected again.

## Backups

Stop the container (or the process), copy the whole data folder, start it
again. With Docker the folder is the `seller-ai-data` volume:

```bash
docker compose stop
docker run --rm -v seller-ai_seller-ai-data:/data -v "$PWD":/backup alpine tar czf /backup/seller-ai-backup.tgz -C /data .
docker compose start
```

## Updates

```bash
git pull
docker compose up -d --build
```

New database migrations run when it starts. A run in progress picks up where it
stopped.

## Reaching it from Claude on the web

Claude Code on the same computer can use `http://localhost:8787/mcp`. Claude on
the web or the desktop app needs a public `https://` address. Put one of these
in front of port 8787 and set `PUBLIC_URL` to the address:

- [Cloudflare Tunnel](https://developers.cloudflare.com/cloudflare-one/connections/connect-networks/)
- [Tailscale Funnel](https://tailscale.com/kb/1223/funnel)
- [Caddy](https://caddyserver.com/docs/quick-starts/reverse-proxy) with your own domain

The setup page's sign-in cookie needs `https://`, or `localhost`. Plain `http://`
on another address will not keep you signed in.

## Limits

- One process per data folder.
- The query limit is 30 seconds, as on Cloudflare. A slow query runs in its own
  thread, so it does not hold up report runs.
- Moving data between a Cloudflare install and a Docker install is not
  supported.
