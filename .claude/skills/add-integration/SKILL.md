---
name: add-integration
description: Add an outside data service (Helium 10, SmartScout, DataDive, Google Sheets or any other) to Sellerinfra's Integrations page when the user asks to add, connect or integrate a tool that is not listed yet.
---

# Add an integration

The user wants a service that Sellerinfra doesn't offer yet. Follow `docs/integrations.md` in this
repo, start to finish:

1. Check the service's API docs: auth method, base URL, read endpoints. API keys are supported;
   OAuth-only or no public API means you stop and say why in one plain sentence.
2. Add the logo to `web/public/logos/`, write `src/integrations/<id>.ts` (copy `junglescout.ts` or
   `keepa.ts`), and list it in `src/integrations/catalog.ts`.
3. Run `npm run typecheck && npm test && npm run test:workers`, then `npm run deploy`.
4. Commit and push to the user's fork.
5. Send a `setup_page_link` with page `integrations` and tell the user to click Connect on the new
   tile. Never ask for the key in chat.
6. After they connect, make one small `integration_call` and tell them what they can now ask.

The user is not technical (see `AGENTS.md`): no code, commands or error text in what you say to them.
