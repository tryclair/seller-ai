import { readFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';

// Usage: npm run status [-- --name another-store]
const name = process.argv.includes('--name')
  ? process.argv[process.argv.indexOf('--name') + 1]
  : 'sellerinfra';
const dir = resolve('.sellerinfra/installations', name ?? 'sellerinfra');
const result = JSON.parse(await readFile(join(dir, 'result.json'), 'utf8')) as { url: string };
const secrets = JSON.parse(await readFile(join(dir, 'secrets.json'), 'utf8')) as {
  ADMIN_API_KEY: string;
};
const headers = { authorization: 'Bearer ' + secrets.ADMIN_API_KEY };
const get = async (path: string) => {
  const response = await fetch(result.url + path, { headers, signal: AbortSignal.timeout(30000) });
  if (!response.ok) throw new Error(`${path} failed with status ${response.status}`);
  return response.json();
};
type Account = {
  id: string;
  kind: string;
  country_code: string;
  name: string | null;
  status: string;
};
type Job = {
  account_id: string;
  job: string;
  enabled: boolean;
  status: string | null;
  step: string | null;
  cursor_end: string | null;
  next_due_at: string | null;
  last_success_at: string | null;
  blocked_reason: string | null;
  error_code: string | null;
};
const STEPS: Record<string, string> = {
  discover: 'starting',
  waiting_for_amazon: 'waiting for Amazon to build the report',
  downloading: 'downloading the report',
  parsing: 'parsing rows',
  loading: 'loading rows',
  publishing: 'publishing',
};
const accounts = (await get('/api/accounts')) as Account[];
const { jobs, partitions } = (await get('/api/sync/status')) as {
  jobs: Job[];
  partitions: { account_id: string; job: string; status: string }[];
};
console.log(result.url);
console.log(`AI connection: ${result.url}/mcp (access key in ${join(dir, 'secrets.json')})`);
for (const a of accounts) {
  console.log(`\n${a.kind} ${a.country_code} ${a.name ?? ''} (${a.status})`);
  const rows = jobs.filter((j) => j.account_id === a.id).sort((x, y) => x.job.localeCompare(y.job));
  for (const j of rows) {
    const published = partitions.filter(
      (p) => p.account_id === a.id && p.job === j.job && p.status === 'published',
    ).length;
    const state = !j.enabled
      ? j.job === 'ext_product_details'
        ? 'disabled: optional, needs KEEPA_API_KEY'
        : 'disabled'
      : j.blocked_reason
        ? 'blocked: ' + j.blocked_reason
        : j.status === 'running' || j.status === 'waiting'
          ? `running: ${STEPS[j.step ?? ''] ?? j.step ?? 'starting'}`
          : j.status === 'failed'
            ? 'failed: ' + (j.error_code ?? 'unknown')
            : j.next_due_at && new Date(j.next_due_at) <= new Date()
              ? 'queued'
              : 'idle';
    console.log(
      `  ${j.job.padEnd(28)} ${state.padEnd(28)} windows=${String(published).padStart(3)}  cursor=${j.cursor_end ?? '-'}  next=${j.next_due_at?.slice(0, 16).replace('T', ' ') ?? '-'}`,
    );
  }
}
