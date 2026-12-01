import { describe, expect, it } from 'vitest';
import { describeStatus, reportName } from '../../src/mcp/summary';
const row = {
  job: 'ads_sp_search_term',
  enabled: 1,
  status: null,
  step: null,
  cursor_end: null,
  next_due_at: null,
  blocked_reason: null,
  error_code: null,
};
describe('plain-language sync status', () => {
  it('names reports for people', () => {
    expect(reportName('ads_sp_search_term')).toBe('Sponsored Products search terms');
    expect(reportName('ads_sb_campaign_placement')).toBe('Sponsored Brands placements');
    expect(reportName('ext_product_details')).toBe('Product details from Keepa');
  });
  it('describes each state without engine words', () => {
    expect(describeStatus({ ...row, status: 'running', step: 'waiting_for_amazon' }, 40)).toBe(
      'Sponsored Products search terms: downloading, waiting for Amazon to prepare a report. 40 days done so far.',
    );
    expect(
      describeStatus(
        { ...row, status: 'ok', cursor_end: '2026-10-21', next_due_at: '2026-10-21T20:30:00.000Z' },
        65,
      ),
    ).toBe(
      'Sponsored Products search terms: up to date through 2026-10-20, 65 days available. Next update 2026-10-21 20:30 UTC.',
    );
    expect(describeStatus({ ...row, status: 'failed', error_code: 'amazon_failed' }, 10)).toContain(
      'retried automatically',
    );
    expect(describeStatus({ ...row, blocked_reason: 'needs_reauth' }, 0)).toBe(
      'Sponsored Products search terms: paused, needs attention. Amazon needs the account connected again.',
    );
    expect(describeStatus({ ...row, job: 'ext_product_details', enabled: 0 }, 0)).toContain(
      'Keepa',
    );
    for (const text of [
      describeStatus({ ...row, blocked_reason: 'decode_limit' }, 3),
      describeStatus({ ...row, blocked_reason: 'waiting_for_source:sp_listings' }, 0),
    ])
      expect(text).not.toMatch(/decode_limit|sp_listings|job|run/);
  });
});
