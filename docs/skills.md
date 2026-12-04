# Seller skills

40 playbooks for Amazon seller jobs: advertising and campaign building, listings, images, inventory, account health,
research and launches. Each one is a folder with a `SKILL.md` under `sellerinfra-skills/skills/`.
Each skill says when to use it, what it needs, the steps and rules, and what to hand back. Its
"In Sellerinfra" section names the synced tables and tools to use and the memory steps.

## Install them for the user

Do this during setup, after the data connection works, and again whenever the user asks to update
their skills. Pick the row for the app the user talks to Claude in. Tell the user only what they
have to click.

| App                         | What to do                                                                                                                                                                                                                                                                                                                                                                                                          |
| --------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Claude Code                 | Run `claude plugin marketplace add <path to this repo>` and then `claude plugin install sellerinfra-skills@sellerinfra`. The skills then work in every folder, as `/sellerinfra-skills:<skill>` or when Claude sees they fit.                                                                                                                                                                                       |
| Claude Desktop or claude.ai | Run `npm run skills:pack`, which builds `dist/sellerinfra-skills.zip`. Open the folder for the user. Tell them: "In Claude, open Customize, then Plugins, click Add, choose Upload plugin, and pick sellerinfra-skills.zip." Skills need "Code execution and file creation" switched on under Settings, Capabilities; tell them to check it. On a Team or Enterprise plan an Owner may have to allow plugins first. |
| Codex                       | Copy each folder in `sellerinfra-skills/skills/` into the Codex skills folder in the user's home folder.                                                                                                                                                                                                                                                                                                            |
| Any other assistant         | If it reads `SKILL.md` folders, copy them where it looks. If not, the playbooks still work as text: when the user asks for one, read the matching `SKILL.md` and follow it.                                                                                                                                                                                                                                         |

To update later: pull the latest code, then repeat the row. In Claude Code,
`claude plugin update sellerinfra-skills@sellerinfra` is enough.

## Status

Each skill's "In Sellerinfra" section starts with its status:

- **Ready**: the data is synced.
- **Partly ready**: works with Keepa or Jungle Scout connected, or with something the user pastes
  in (reviews, a screenshot). The skill says what to do without it.
- **Not ready yet**: the data is not synced (FBA inventory, return reasons, account health, B2B
  orders, review text). The skill tells the user in one sentence and offers the closest thing it
  can do now.

| Group         | Skills                                                                                                                                                                                                                                                                                                                                                                    |
| ------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Ready         | ads-ops, sc-ops, title-optimisation, title-compliance-refresh, search-term-harvesting, wasted-spend-hunt, bid-and-budget-review, campaign-structure-audit, tacos-ad-dependency, ads-performance-review, sponsored-brands-display-review, buy-box-investigation, support-case-writer, revenue-trend-analysis, brand-audit-scorecard, new-brand-deep-dive, launch-checklist |
| Partly ready  | listing-copy-seo-audit, main-image-tactics, compliant-main-image, listing-image-set, a-plus-image-suite, suppressed-main-image-fix, fba-fee-audit, unauthorised-seller-check, asin-deep-research, market-research, category-price-map, competitor-keyword-gap, competitor-threat-scan, pre-launch-go-no-go, sale-event-readiness                                          |
| Not ready yet | replenishment-plan, overstock-storage-decisions, reimbursement-claims-finder, stranded-inventory-fix, returns-diagnosis, account-health-diagnosis, b2b-sales-analysis, competitor-review-mining                                                                                                                                                                           |

When new data starts syncing (FBA inventory reports, for example), update the status and the
data list in those skills.

## Edit them

- Change a skill: edit its `SKILL.md`. Keep the header (`name` equal to the folder name, and a
  `description` with "Use when"), and keep the "In Sellerinfra" section.
- Change a rule or threshold that every skill shares: edit `sellerinfra-skills/shared-rules.md`,
  then run `npm run skills`, which copies it into every skill that has the shared block.
  `ads-ops` and `sc-ops` have none: they only carry out changes, so the analysis thresholds do not apply.
- Add a skill: copy a folder, rename it (lower case, hyphens), and write it the same way.
- `npm test` checks every skill: the header, the shared rules, and that every table and tool it
  names exists. A renamed table fails the test instead of misleading a buyer.
