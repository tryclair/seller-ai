# Adding an integration

How Claude adds an outside data service (Helium 10, SmartScout, DataDive, Google Sheets…) when
the user asks "Add <service> to my integrations". The user is not technical: do every step
yourself, ask them only for things only they can do, and talk about it in plain words.

## What an integration is

One file in `src/integrations/`, listed in `src/integrations/catalog.ts`. That one entry gives:

- a tile on the setup page's Integrations view, with a guided connect window built from the entry;
- an encrypted key in the user's own database (table `control_integrations`, no migration needed);
- live calls through the MCP tool `integration_call`, limited to the endpoints the entry allows.
  The engine adds the key; Claude never sees it.

A nightly download into a table is optional and a separate step (Level 2 below). Most services
only need Level 1.

## Before you start

1. Find the service's public API documentation. Confirm three things from the docs, not memory:
   - how a third-party app authenticates (API key, key plus account id, OAuth);
   - the base URL and how the key is sent (header name and format, or query parameter);
   - the read endpoints worth allowing, with method and path.
2. Pick the auth level:
   - API key, or key plus a second value: supported now. Continue.
   - OAuth only: not supported by this guide yet. Tell the user in one sentence that this
     service needs a sign-in flow that isn't built yet, and stop.
   - No public API (Helium 10's tools, for example, have none for outside apps): tell the user the
     service doesn't let other apps read its data, and stop. Never scrape a website.
3. Only read endpoints. Never allow an endpoint that changes data on the service.

## Level 1: connect and live calls

1. **Logo.** Save the service's square app icon as `web/public/logos/<id>.png` or `.svg` (64 to 256 px,
   from the service's own site: its apple-touch-icon or favicon). Open the file and check it is a
   real image. An SVG must contain no `<script>`, `on…=` attributes, `<foreignObject>` or external
   links. No good icon: leave `logo` out and set `color`; the page shows the name's initials.
2. **Entry.** Create `src/integrations/<id>.ts`, copying `junglescout.ts` (key plus key name) or
   `keepa.ts` (one key, with a check). Fill every field of `IntegrationDef` in
   `src/integrations/types.ts`:
   - `id`: lower case, `a-z 0-9 _`, never changed later.
   - `blurb`: one sentence on what the user gets, no jargon.
   - `open` and `steps`: where the key is and how to copy it, from the service's own help pages.
     Two or three short steps. Use the service's exact button names in `**bold**`.
   - `fields`: the key first (`secret: true`). A second value that is not secret gets
     `secret: false`, and a `default` when there is a sensible one.
   - `check`: when the service has a cheap, free endpoint that rejects a bad key, call it and throw
     `AppError('key_rejected', '<Name> did not accept this key. Check it and try again.', 400)`.
     Never use an endpoint that spends the user's credits.
   - `api.base`: `https://host` plus any fixed prefix, no trailing slash.
   - `api.auth`: return the headers or query parameters that carry the key.
   - `api.allow`: one item per read endpoint, `path` anchored with `^` and `$`, and a `note` with the
     parameters Claude needs. Keep it to the endpoints that answer real seller questions.
   - `api.notes`: cost per call, rate limits, request body shape.
   - `syncs: false` for Level 1.
3. **List it** in `src/integrations/catalog.ts`.
4. **Test.** `npm run typecheck && npm test && npm run test:workers`. The catalog test checks every
   entry (logo file, anchored paths, https, fields). Fix what it reports.
5. **Deploy.** `npm run deploy`. No prompt is expected; if one appears, ask the user to run
   `bash scripts/deploy.sh` in their terminal.
6. **Save the change.** Commit to the user's fork with a plain message, for example
   `Add Helium 10 integration`, and push.
7. **Hand over.** Get a sign-in link with the MCP tool `setup_page_link`, page `integrations`, and
   tell the user: "Open this link, click Connect on <Service>, and follow the three steps."
   Never ask the user to paste the key into the chat.
8. **Prove it.** After they connect, call `list_integrations`, then one small `integration_call`
   and tell the user in one sentence what you can now look up for them.

## Level 2: a nightly download (optional)

Only when the user wants history kept, or the same data is needed every day. Follow the Keepa
example end to end:

- a report rule in `src/registry/` (`ext_product_details.ts`), with its table and key;
- the provider in `src/types.ts` (`provider` union) and its client in `src/amazon/` (`keepa-client.ts`);
- the provider branches in `src/workflows/service.ts`;
- job seeding that turns the report on when the key exists (`seedJobs` in `src/control/dispatch.ts`);
- `syncs: true` in the entry, `npm run catalog`, tests, deploy.

Read `CLAUDE.md` and `architecture.md` first; the rules there (immutable raw files, fenced claims,
whole-report publish) apply.

## What to tell the user

- Before: "I'll add <Service>. It takes a few minutes, then you paste your key on your setup page."
- Can't be done: one sentence on why, nothing technical. "Helium 10 doesn't let other apps read
  its data, so I can't connect it."
- After: what they can now ask, for example "Ask me which keywords your top product ranks for."
