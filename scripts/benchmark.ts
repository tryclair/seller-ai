import { mkdir } from 'node:fs/promises';
import { createWriteStream } from 'node:fs';
import { once } from 'node:events';
import { createHash } from 'node:crypto';
import { DiskBucket } from './lib/disk-bucket';
import { makeChunks } from '../src/load/chunks';
import { getJob } from '../src/registry';
import type { Env, Account, RawManifest, Plan, ChunkManifest } from '../src/types';
const count = Number(process.argv[2] ?? 100000);
if (!Number.isInteger(count) || count < 1 || count > 1000000)
  throw new Error('Choose between 1 and 1,000,000 rows.');
const sourceId = 'bench_' + crypto.randomUUID().replaceAll('-', ''),
  bucket = new DiskBucket('.sellerinfra/bench/' + sourceId);
await mkdir(bucket.root, { recursive: true });
const key = 'source.json',
  stream = createWriteStream(bucket.path(key)),
  hash = createHash('sha256');
let bytes = 0;
async function write(value: string) {
  hash.update(value);
  bytes += Buffer.byteLength(value);
  if (!stream.write(value)) await once(stream, 'drain');
}
await write('{"reportSpecification":{},"dataByDepartmentAndSearchTerm":[');
for (let i = 0; i < count; i++)
  await write(
    (i ? ',' : '') +
      JSON.stringify({
        departmentName: 'All',
        searchTerm: 'search term ' + i,
        searchFrequencyRank: i + 1,
        clickedAsin: 'B000000001',
        clickShareRank: 1,
        clickShare: 0.12345,
        conversionShare: 0.23456,
      }),
  );
await write(']}');
stream.end();
await once(stream, 'finish');
const plan: Plan = {
  version: 1,
  jobVersion: 1,
  mode: 'replay',
  window: { start: '2026-10-04', end: '2026-10-11' },
  asOf: '2026-10-14T12:00:00Z',
  timezone: 'America/Los_Angeles',
  generation: '1',
  target: '2026-10-11',
  partitionKind: 'week',
};
const manifest: RawManifest = {
  version: 1,
  sourceId,
  accountId: 'benchmark',
  job: 'sp_ba_search_terms',
  plan,
  part: { id: 'main' },
  rawKey: key,
  compression: 'none',
  format: 'json',
  capturedAt: plan.asOf,
  bytes,
  checksum: hash.digest('hex'),
};
await bucket.put('manifest.json', JSON.stringify(manifest));
const account: Account = {
  id: 'benchmark',
  kind: 'seller',
  amazon_id: 'benchmark',
  marketplace_id: 'ATVPDKIKX0DER',
  country_code: 'US',
  region: 'NA',
  business_key: 'benchmark',
  currency_code: 'USD',
  source_timezone: 'America/Los_Angeles',
  name: 'Synthetic benchmark',
  status: 'active',
  credentials_version: 1,
  lwa_client_id: null,
};
const start = performance.now(),
  cpu = process.cpuUsage(),
  resultKey = await makeChunks(
    { RAW: bucket } as unknown as Env,
    'manifest.json',
    getJob('sp_ba_search_terms'),
    account,
  ),
  result = await (await bucket.get(resultKey))!.json<ChunkManifest>();
const used = process.cpuUsage(cpu);
console.log(
  JSON.stringify(
    {
      environment: 'Node 22 on local machine; not Cloudflare',
      fixture: 'Synthetic Brand Analytics search terms',
      rows: result.rows,
      rawMiB: Number((bytes / 1024 / 1024).toFixed(2)),
      chunks: result.chunks.length,
      elapsedSeconds: Number(((performance.now() - start) / 1000).toFixed(2)),
      cpuSeconds: Number(((used.user + used.system) / 1000000).toFixed(2)),
      peakProcessRSSMiB: Number((process.resourceUsage().maxRSS / 1024).toFixed(2)),
      largestRealFileVerified: false,
    },
    null,
    2,
  ),
);
