import { mkdir, writeFile } from 'node:fs/promises';
import { REPORT_JOBS } from '../src/registry';
await mkdir('docs', { recursive: true });
const lines = [
  '# Report jobs',
  '',
  'Each job has one contract file. Keys also start with `account_id`.',
  '',
  'History below is the configured fetch policy. It is not a promise that Amazon has data for every date.',
  '',
  '| Job | Account | History days | Window days | Key | State |',
  '| --- | --- | ---: | ---: | --- | --- |',
];
for (const j of REPORT_JOBS) {
  const path =
    j.provider === 'ads' && j.acquisition === 'report' ? 'ads/' : j.provider === 'sp' ? 'sp/' : '';
  lines.push(
    `| [${j.name}](../src/registry/${path}${j.name}.ts) | ${j.accountKind} | ${j.lookbackDays} | ${j.windowDays} | ${j.key.join(', ')} | ${j.blockedReason ? 'Contract check needed' : j.provider === 'keepa' ? 'Needs Keepa key' : 'Enabled'} |`,
  );
}
lines.push(
  '',
  '## Notes',
  '',
  '- Ads reports use stable IDs. Names stay as labels.',
  '- Ads total spend uses campaign reports only.',
  '- Order rows use the order line ID. P&L groups them by order and SKU.',
  '- Brand Analytics search terms keep department and clicked ASIN in the key.',
  '- Vendor sales keep the distributor view. Do not add both views together.',
  '- Settlements keep valid repeated lines. A newer document replaces its full stable settlement.',
  '- Listings and portfolios are complete current snapshots.',
  '- Keepa merges only its fixed ASIN/domain inputs.',
  '- Only typed columns are stored. The raw report stays in R2; add a column and replay to load an unmapped field.',
  '- Return identity and SB purchased-product contracts stay blocked. Add a real fixture before clearing those source-code blocks.',
  '',
  '## Source references',
  '',
  'The initial Ads fields were ported from the existing Clair report contracts.',
  'Current SP-API date rules and schemas were checked against these primary sources:',
  '',
  '- [Amazon report types and source schemas](https://developer-docs.amazon.com/sp-api/docs/report-type-values-analytics)',
  '- [Amazon order report fields](https://developer-docs.amazon.com/sp-api/docs/report-type-values-order)',
  '- [Vendor sales schema](https://github.com/amzn/selling-partner-api-models/blob/main/schemas/reports/vendorSalesReport.json)',
  '- [Cloudflare Workflow limits](https://developers.cloudflare.com/workflows/reference/limits/)',
  '',
  'Live account tests are still required. Local fixtures prove engine behavior, not API entitlement.',
  '',
);
await writeFile('docs/jobs.md', lines.join('\n'));
