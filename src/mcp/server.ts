import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { WebStandardStreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js';
import { z } from 'zod';
import type { Background } from '../platform/types';
import type { Env } from '../types';
import { executeQuery } from '../query/executor';
import { listTables, describeTable } from '../query/catalog';
import { all } from '../db/client';
import { safeError } from '../errors';
import { describeStatus, type StatusRow } from './summary';
import { readMemory, readLog, appendLog, saveProfile, saveAccount } from '../memory';
import { signInLink } from '../ui/auth';
import { teamState, addTeamEmail, removeTeamEmail } from '../ui/team';
import { integrationsForClaude, callIntegration, CallInput } from '../integrations';
import {
  proposeChanges,
  listChangeSets,
  getChangeSet,
  applyChangeSet,
  discardChangeSet,
  proposeUndo,
  changeSettings,
} from '../changes';
import {
  listCampaigns,
  getCampaign,
  portfolios,
  findCategories,
  categoryBrands,
} from '../changes/lookup';
import { AppError } from '../errors';
// What every AI client is told on connect. Most buyers never see any other guidance.
const INSTRUCTIONS = [
  "This server holds the user's own Amazon Ads and Seller data, copied nightly into their cloud account.",
  'The user is not technical. Never mention tables, SQL, jobs, errors, or infrastructure to them. Answer in plain business language and lead with what to do.',
  'Start with sync_status to see what data exists and how fresh it is. Use list_tables and describe_table to learn the views, then query with SQLite SQL.',
  'Start from the views: ads_daily for ad spend and attributed sales by day and campaign, sales_daily for Seller sales and traffic by ASIN, orders_pnl for order-level profit after fees, accounts for the connected accounts.',
  'Always filter by account_id or business_key. Never add money across currencies. Never add spend from different report grains; only ads_daily is safe for spend totals.',
  'IDs are text. Money is a number in the account currency. Dates are YYYY-MM-DD in the account timezone.',
  'A missing day is a gap, not zero. Check source_freshness before saying there were no sales. The last 14 days keep changing as Amazon attributes sales to earlier clicks; say so when comparing recent days.',
  'Integrations: list_integrations shows which outside services (Keepa, Jungle Scout, others) are connected; integration_call fetches live data from them. If one the user needs is not connected, send a setup_page_link with page integrations. If the user wants a service that is not listed, tell them: open Claude Code in your Sellerinfra folder and say "Add <service> to my integrations".',
  'Changes on Amazon: before changing ads, look at the live account with ads_list_campaigns, ads_get_campaign and ads_list_portfolios. You can change ads and listings, but only through propose_changes, and only after the user agrees with the plan in chat. Never apply anything on your own. Proposing reads the current values from Amazon, checks the safety limits and returns a link: give it to the user and say "Open this link to review and approve." Approval happens on their setup page; apply_changes works only if the user switched on chat approval there, and then only after they said yes to that exact set. After a set is applied, check get_changes for items that failed or were skipped, tell the user in plain words, and log what changed with memory_log. If something went wrong, offer undo_changes. Respect the profile: its rules (for example never pausing a hero product) override any analysis.',
  'Team: people sign in to the setup page with their email when email login is on (team_list). Add or remove people with team_add and team_remove, only when the owner asks. If it is off, send a setup_page_link with page team so the owner can turn it on.',
  'Memory: each account has three files. The profile is what the user tells you: their business, goal, targets, costs, budgets, priority products, sale seasons and rules. The account summary is what you learn from the data: products, campaign setup, recent numbers, open issues, what was tried. The daily log records each analysis and action. Call memory_read for the account before any analysis and follow its nextStep.',
  'First action once an account has data: if memory_read says profileSaved is false, set up the profile before analysing, even if the user asked something else (answer briefly first if it is quick, then start). Say you have a few questions so your advice fits their business. Ask two or three at a time, in plain words, in this order: what they sell and their main goal right now (growth, profit, or a launch); their ACoS or TACoS target, or the margin they need; product cost as a share of price; monthly ad budget; hero products; sale seasons; anything you must never do. Suggest an answer from the data where you can ("your ACoS has been about 30%; is that the target?"). Unknown answers stay "not set". Save with memory_save_profile, then write the account summary with memory_save_account.',
  'Keep memory current: when the user states a target, cost or rule, update the profile (rewrite the whole file, keep its sections). Rewrite the account summary after each analysis that changes the picture, and at least once a week when you work on the account; set its Updated line to today. After an analysis or a recommended action, add a 2 to 5 line entry with memory_log. Never show file names or paths to the user; say "I have noted that".',
].join(' ');
export async function mcpFetch(
  request: Request,
  env: Env,
  ctx: Background & { auth?: { scope?: string[] } },
): Promise<Response> {
  const auth = ctx.auth;
  if (!auth?.scope?.includes('read'))
    return Response.json({ error: 'Read access is required.' }, { status: 403 });
  const server = new McpServer(
    { name: 'sellerinfra', version: '0.1.0' },
    { instructions: INSTRUCTIONS },
  );
  const tool = (
    name: string,
    description: string,
    schema: Record<string, z.ZodType>,
    fn: (input: Record<string, unknown>) => Promise<unknown>,
    readOnly = true,
    openWorld = false,
  ) => {
    server.registerTool(
      name,
      {
        description,
        inputSchema: schema,
        annotations: { readOnlyHint: readOnly, idempotentHint: readOnly, openWorldHint: openWorld },
      },
      async (input) => {
        try {
          return { content: [{ type: 'text' as const, text: JSON.stringify(await fn(input)) }] };
        } catch (error) {
          return {
            isError: true,
            content: [{ type: 'text' as const, text: JSON.stringify(safeError(error)) }],
          };
        }
      },
    );
  };
  tool(
    'list_tables',
    'List the views and report tables that can be queried. Views (ads_daily, sales_daily, orders_pnl, accounts) are the safe starting points.',
    {},
    () => listTables(env),
  );
  tool(
    'describe_table',
    'Show the columns of one view or table, what one row means, and the rules for querying it.',
    { table: z.string() },
    (v) => describeTable(env, String(v.table)),
  );
  tool(
    'query',
    'Run one read-only SELECT in SQLite SQL. At most 1,000 rows, 2 MiB, 30 seconds; an inner LIMIT does not raise the cap. Filter by account_id. Money is a number in the account currency; IDs are text. The result includes freshness: how old each source is and which days are gaps.',
    { sql: z.string() },
    (v) => executeQuery(env, String(v.sql)),
  );
  tool(
    'list_accounts',
    'List the connected Amazon accounts with their kind (ads, seller, vendor), marketplace, currency, timezone, and business label.',
    {},
    () => all(env.DB, 'SELECT * FROM accounts ORDER BY id'),
  );
  tool(
    'sync_status',
    'Show what data has been downloaded and how fresh it is. Returns a plain-language summary per report that can be repeated to the user as is, plus the detailed rows.',
    { accountId: z.string().optional() },
    async (v) => {
      const id = v.accountId ?? null;
      const jobs = await all<StatusRow & { account_id: string }>(
        env.DB,
        'SELECT * FROM sync_status WHERE (? IS NULL OR account_id=?) ORDER BY account_id,job',
        [id, id],
      );
      const days = await all<{ account_id: string; job: string; n: number }>(
        env.DB,
        "SELECT account_id,job,count(*) AS n FROM source_freshness WHERE status='published' AND (? IS NULL OR account_id=?) GROUP BY account_id,job",
        [id, id],
      );
      const done = new Map(days.map((d) => [d.account_id + ':' + d.job, Number(d.n)]));
      return {
        summary: jobs.map((j) => describeStatus(j, done.get(j.account_id + ':' + j.job) ?? 0)),
        jobs,
      };
    },
  );
  tool(
    'memory_read',
    "Read an account's memory: the profile (the user's business, goals, targets, costs, rules), the account summary (what the data shows), and the day-wise log of recent analyses and actions. Call this before analysing an account and follow nextStep when it is set.",
    { accountId: z.string(), days: z.number().int().min(0).max(90).optional() },
    (v) => readMemory(env, String(v.accountId), (v.days as number | undefined) ?? 14),
  );
  tool(
    'memory_history',
    "Read an account's log entries between two dates (YYYY-MM-DD, account timezone).",
    { accountId: z.string(), from: z.string(), to: z.string() },
    (v) => readLog(env, String(v.accountId), String(v.from), String(v.to)),
  );
  tool(
    'memory_log',
    "Append a short Markdown entry to today's log for an account: what was analysed, the key numbers, what was recommended or decided. 2 to 5 lines.",
    { accountId: z.string(), entry: z.string() },
    (v) => appendLog(env, String(v.accountId), String(v.entry)),
    false,
  );
  tool(
    'memory_save_account',
    "Replace an account's summary Markdown: products, campaign setup, last-30-day numbers, open issues, what was tried. Read it first with memory_read, keep the sections, and set the Updated line to today.",
    { accountId: z.string(), markdown: z.string() },
    (v) => saveAccount(env, String(v.accountId), String(v.markdown)),
    false,
  );
  tool(
    'memory_save_profile',
    "Replace an account's profile Markdown with what the user told you. Read it first with memory_read, change only what the user stated, and keep the sections (Business, Targets, Costs, Priorities, Preferences, Notes).",
    { accountId: z.string(), markdown: z.string() },
    (v) => saveProfile(env, String(v.accountId), String(v.markdown)),
    false,
  );
  tool(
    'setup_page_link',
    'Make a one-time link that signs the user in to their setup page, where they connect Amazon accounts, see how each report is syncing, read memory, and connect integrations such as Keepa or Jungle Scout. The link works once, for 15 minutes. Give it to the user as a link to click. Optionally open a page: accounts (the home page), connect, data, memory, integrations, changes, or team.',
    {
      page: z
        .enum(['accounts', 'connect', 'data', 'memory', 'integrations', 'changes', 'team'])
        .optional(),
    },
    (v) =>
      signInLink(env, env.PUBLIC_URL ?? new URL(request.url).origin, v.page as string | undefined),
    false,
  );
  tool(
    'team_list',
    'Show whether email login to the setup page is on and which emails may sign in. When it is off, the owner turns it on from the Team page: send a setup_page_link with page team.',
    {},
    () => teamState(env).then((t) => (t.on ? { on: true, emails: t.emails } : { on: false })),
  );
  tool(
    'team_add',
    'Let one more person sign in to the setup page with their email. They open the setup page address, type their email, and enter the code Cloudflare emails them. Only after the owner asks for it in chat.',
    { email: z.string() },
    (v) => addTeamEmail(env, v).then((t) => (t.on ? { emails: t.emails } : t)),
    false,
    true,
  );
  tool(
    'team_remove',
    'Stop one person from signing in to the setup page and end their open session. Only after the owner asks for it in chat.',
    { email: z.string() },
    (v) => removeTeamEmail(env, v).then((t) => (t.on ? { emails: t.emails } : t)),
    false,
    true,
  );
  tool(
    'list_integrations',
    'List the outside data services (Keepa, Jungle Scout, and any added later), whether each is connected, and the live calls each allows with notes on cost and parameters.',
    {},
    () => integrationsForClaude(env),
  );
  tool(
    'integration_call',
    'Make one live call to a connected outside service, for data not in the nightly reports (for example keyword search volumes). Use only an endpoint from list_integrations. The engine adds the user’s key. Calls may cost the user credits on that service; prefer stored data first and keep requests small.',
    {
      integration: z.string(),
      method: z.enum(['GET', 'POST']).optional(),
      path: z.string(),
      query: z.record(z.string(), z.union([z.string(), z.number(), z.boolean()])).optional(),
      body: z.unknown().optional(),
    },
    (v) => callIntegration(env, CallInput.parse(v)),
    true,
    true,
  );
  const origin = env.PUBLIC_URL ?? new URL(request.url).origin;
  const withLink = async <T extends { id: string }>(set: T) => ({
    ...set,
    approveLink: (await signInLink(env, origin, 'changes')).url,
  });
  tool(
    'propose_changes',
    'Propose changes on Amazon for one account, for the user to approve. Nothing is sent to Amazon yet. Item types: ads_campaign {campaignId, state?, dailyBudget?, portfolioId?}; ads_ad_group {adGroupId, state?, defaultBid?}; ads_keyword {keywordId, state?, bid?}; ads_target {targetId, state?, bid?}; ads_product_ad {adId, state}; ads_new_campaign {key, name, targetingType AUTO|MANUAL, dailyBudget, biddingStrategy?, startDate?, portfolioId?}; ads_new_ad_group {key, campaignId, name, defaultBid}; ads_new_product_ad {campaignId, adGroupId, sku or asin}; ads_new_keyword {campaignId, adGroupId, keywordText, matchType EXACT|PHRASE|BROAD, bid}; ads_new_target {campaignId, adGroupId, asin, bid}; ads_new_category_target {campaignId, adGroupId, categoryId, categoryName?, brandId?, brandName?, priceMin?, priceMax?, ratingMin?, ratingMax?, bid} (ids from ads_find_categories and ads_category_brands); ads_new_negative_keyword {campaignId, adGroupId?, keywordText, matchType NEGATIVE_EXACT|NEGATIVE_PHRASE}; ads_new_negative_target {campaignId, adGroupId, asin}; Sponsored Brands (existing campaigns only; new Brands campaigns are built in the Amazon console): sb_campaign {campaignId, state?, dailyBudget?, portfolioId?}; sb_ad_group {adGroupId, state}; sb_ad {adId, state}; sb_keyword {keywordId, state?, bid?}; sb_target {targetId, state?, bid?}; sb_new_keyword {campaignId, adGroupId, keywordText, matchType, bid}; sb_new_target {campaignId, adGroupId, asin, bid}; sb_new_negative_keyword {campaignId, adGroupId, keywordText, matchType NEGATIVE_EXACT|NEGATIVE_PHRASE}; sb_new_negative_target {campaignId, adGroupId, asin or brandId}. Sponsored Display (product targeting): sd_campaign {campaignId, state?, dailyBudget?, portfolioId?}; sd_ad_group {adGroupId, state?, defaultBid?}; sd_product_ad {adId, state}; sd_target {targetId, state?, bid?}; sd_new_campaign {key, name, dailyBudget, startDate?, portfolioId?}; sd_new_ad_group {key, campaignId, name, defaultBid, bidOptimization? clicks|conversions|reach}; sd_new_product_ad {campaignId, adGroupId, sku or asin}; sd_new_target {campaignId, adGroupId, asin, bid}; sd_new_category_target (same fields as ads_new_category_target); sd_new_negative_target {campaignId, adGroupId, asin or brandId}. listing_price {sku, price}; listing_quantity {sku, quantity} (merchant-fulfilled only); listing_text {sku, title?, bullets?, description?}; listing_image {sku, slot main|1-8|swatch, url} (url is a public https link from Imgur, Dropbox or any host that serves the image itself; ask the user to upload there and paste the link; Google Drive links do not work). state is ENABLED or PAUSED. Money is in the account currency. Ids are Amazon ids as text, from ads_get_campaign or the report tables; "$key" refers to a new campaign or ad group earlier in the same set. Ad changes need an Advertising account, listing changes a Seller account. Returns the set with a readable line per change and approveLink for the user.',
    {
      accountId: z.string(),
      title: z.string(),
      reason: z.string(),
      items: z.array(z.record(z.string(), z.unknown())),
    },
    async (v) => withLink(await proposeChanges(env, v)),
    false,
    true,
  );
  tool(
    'ads_list_campaigns',
    'Live list of campaigns in an Advertising account, straight from Amazon: id, name, type, state, daily budget, bidding strategy, portfolio. adProduct is SP (Sponsored Products, the default), SB (Sponsored Brands) or SD (Sponsored Display). Optional name (matches words in the name) and portfolioId filters. Use it to find a campaign to copy and to check a new name is not taken; the report tables miss campaigns created today or without impressions.',
    {
      accountId: z.string(),
      adProduct: z.enum(['SP', 'SB', 'SD']).optional(),
      name: z.string().optional(),
      portfolioId: z.string().optional(),
      includeArchived: z.boolean().optional(),
    },
    (v) => listCampaigns(env, v),
    true,
    true,
  );
  tool(
    'ads_get_campaign',
    'Live structure of one campaign, straight from Amazon: its settings, then each ad group with its default bid, ads (ASIN or SKU; for Sponsored Brands the products each ad shows), keywords (text, match type, bid), product and category targets (bid), and negatives, all with their ids. adProduct is SP (default), SB or SD. Use it before copying or changing a campaign.',
    {
      accountId: z.string(),
      adProduct: z.enum(['SP', 'SB', 'SD']).optional(),
      campaignId: z.string(),
    },
    (v) => getCampaign(env, v),
    true,
    true,
  );
  tool(
    'ads_list_portfolios',
    'Live list of portfolios in an Advertising account: id, name, state, budget. Use the id as portfolioId in propose_changes.',
    { accountId: z.string() },
    (v) => portfolios(env, v),
    true,
    true,
  );
  tool(
    'ads_find_categories',
    'Amazon categories that can be targeted, suggested from up to 50 product ASINs (your own or a competitor’s): category id, name and path. Use the id in an ads_new_category_target.',
    { accountId: z.string(), asins: z.array(z.string()) },
    (v) => findCategories(env, v),
    true,
    true,
  );
  tool(
    'ads_category_brands',
    'Brands inside one category, to narrow a category target to a brand. Optional search text filters by brand name.',
    { accountId: z.string(), categoryId: z.string(), search: z.string().optional() },
    (v) => categoryBrands(env, v),
    true,
    true,
  );
  tool(
    'list_changes',
    'List recent change sets, newest first, with their status (proposed, applied, partly_applied, failed, discarded). Optional accountId and status filters.',
    { accountId: z.string().optional(), status: z.string().optional() },
    (v) =>
      listChangeSets(env, {
        accountId: v.accountId as string | undefined,
        status: v.status as string | undefined,
      }),
  );
  tool(
    'get_changes',
    'Show one change set: every change with its value before, and after it was applied, whether each one worked, failed (with Amazon’s reason) or was skipped.',
    { id: z.string() },
    (v) => getChangeSet(env, String(v.id)),
  );
  tool(
    'apply_changes',
    'Apply a proposed change set on Amazon. Works only when the user has switched on chat approval on their setup page, and only after the user said yes to this exact set in this conversation. Otherwise send them the approve link. If the user wants only some of the changes, pass items: their positions in get_changes, counting from 1. The rest are discarded and never sent.',
    {
      id: z.string(),
      items: z.array(z.number().int().min(1)).min(1).optional(),
    },
    async (v) => {
      if (!(await changeSettings(env)).chatApproval)
        throw new AppError(
          'approve_on_page',
          'Approval happens on the setup page. Send the user the approve link from propose_changes.',
          403,
        );
      const items = v.items as number[] | undefined;
      return applyChangeSet(
        env,
        String(v.id),
        'claude',
        items?.map((n) => n - 1),
      );
    },
    false,
    true,
  );
  tool(
    'undo_changes',
    'Propose putting back what an applied change set changed: old bids, budgets, statuses, prices and text, and pausing anything it created. Negatives cannot be undone automatically. The undo is itself a proposal the user approves.',
    { id: z.string() },
    async (v) => withLink(await proposeUndo(env, String(v.id))),
    false,
    true,
  );
  tool(
    'discard_changes',
    'Discard a proposed change set the user does not want. Nothing is sent to Amazon.',
    { id: z.string() },
    (v) => discardChangeSet(env, String(v.id)),
    false,
  );
  const transport = new WebStandardStreamableHTTPServerTransport({
    sessionIdGenerator: undefined,
    enableJsonResponse: true,
  });
  await server.connect(transport);
  const response = await transport.handleRequest(request);
  ctx.waitUntil(Promise.resolve().then(() => server.close()));
  return response;
}
