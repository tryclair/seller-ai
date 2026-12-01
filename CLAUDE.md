# Working on Sellerinfra

- Read `README.md`, `architecture.md`, and `AGENTS.md` first.
- Add report rules in one file under `src/registry`.
- Add outside services in one file under `src/integrations`, following `docs/integrations.md`.
- Seller skills live in `sellerinfra-skills/skills/`, one folder each; see `docs/skills.md`.
- Keep provider rules out of the Workflow wrapper.
- Keep raw files immutable. Save them before parsing.
- Keep claims and publication fenced by the same account/job row.
- Use source generations for stale-replay checks. Empty results need this too.
- Never publish part of a report.
- Never log tokens, database URLs, report bodies, or signed download URLs.
- Add tests for key changes and failure paths.
- Keep unknown source contracts blocked.
- Run typecheck, unit, Workers, and build checks.
- Do not change old migrations after a release. Add a new migration.

The cron runs each minute. It starts due jobs. Job dates live in D1.
The Workflow wrapper only owns steps, retries, and sleeps.
Domain code lives in services, provider adapters, and report contracts.
