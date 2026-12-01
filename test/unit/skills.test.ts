import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { REPORT_JOBS } from '../../src/registry';
import { INTEGRATIONS } from '../../src/integrations/catalog';
import { skillDirs, skillPath, outdated } from '../../scripts/skills';
import { ChangeItem } from '../../src/changes/types';
// Every name a skill tells Claude to use must exist, so a renamed table breaks this test, not a buyer.
const VIEWS = [
  'accounts',
  'ads_daily',
  'sales_daily',
  'orders_pnl',
  'sync_status',
  'source_freshness',
  'returns_clean',
  'fees',
  'orders',
  'final_fees',
  'mart_status',
  'agg_ads_daily',
];
const TOOLS = [
  'query',
  'memory_read',
  'memory_log',
  'memory_history',
  'memory_save_profile',
  'memory_save_account',
  'setup_page_link',
  'list_integrations',
  'integration_call',
  'propose_changes',
  'apply_changes',
  'get_changes',
  'list_changes',
  'undo_changes',
  'discard_changes',
  'ads_list_campaigns',
  'ads_get_campaign',
  'ads_list_portfolios',
  'ads_find_categories',
  'ads_category_brands',
  'list_tables',
  'describe_table',
  'sync_status',
  'nextStep',
];
const COLUMNS = ['account_id', 'business_key', 'item_name', 'asin1'];
const known = new Set([
  ...REPORT_JOBS.map((j) => j.name),
  ...VIEWS,
  ...TOOLS,
  ...COLUMNS,
  ...INTEGRATIONS.map((i) => i.id),
  ...ChangeItem.options.map((o) => o.shape.type.value),
  ...skillDirs(),
]);
describe('seller skills', () => {
  const names = skillDirs();
  it('ships every skill with its shared rules up to date', () => {
    expect(names.length).toBeGreaterThanOrEqual(39);
    expect(outdated()).toEqual([]);
  });
  for (const name of names)
    it(`${name} is a valid skill that names only real tables and tools`, () => {
      const text = readFileSync(skillPath(name), 'utf8');
      const head = /^---\nname: ([^\n]+)\ndescription: "([^"]+)"\n---\n/.exec(text);
      expect(head).not.toBeNull();
      expect(head![1]).toBe(name);
      expect(name).toMatch(/^[a-z0-9]+(-[a-z0-9]+)*$/);
      expect(name.length).toBeLessThanOrEqual(64);
      expect(head![2].length).toBeLessThanOrEqual(1024);
      expect(head![2]).toContain('Use when');
      expect(text).toContain('## In Sellerinfra');
      expect(text).toMatch(/\*\*Status: (Ready|Partly ready|Not ready yet)/);
      const used = [...text.matchAll(/`([a-z][a-z0-9]*(?:[_-][a-z0-9]+)+|[a-z]+)`/g)].map(
        (m) => m[1]!,
      );
      const unknown = [...new Set(used)].filter(
        (u) => (u.includes('_') || u.includes('-')) && !known.has(u),
      );
      expect(unknown).toEqual([]);
    });
});
