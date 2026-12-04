import type { SqlDatabase } from '../src/platform/types';
import type { Env, Account, Plan, Run, RawManifest, Row } from '../src/types';
import { getJob } from '../src/registry';
import { sha256, canonical } from '../src/util';
import { all, batch, one, run, stmt } from '../src/db/client';
import { stageChunk } from '../src/load/stage';
import { makeChunks } from '../src/load/chunks';
import { readManifest } from '../src/load/archive';
export class MemoryBucket {
  values = new Map<string, Uint8Array>();
  async put(key: string, value: string | Uint8Array | ArrayBuffer) {
    this.values.set(
      key,
      typeof value === 'string' ? new TextEncoder().encode(value) : new Uint8Array(value),
    );
    return {};
  }
  async head(key: string) {
    return this.values.has(key) ? { key, size: this.values.get(key)!.length } : null;
  }
  async get(key: string) {
    const bytes = this.values.get(key);
    if (!bytes) return null;
    return {
      key,
      size: bytes.length,
      body: new Response(bytes as BodyInit).body!,
      text: async () => new TextDecoder().decode(bytes),
      json: async <T>() => JSON.parse(new TextDecoder().decode(bytes)) as T,
    };
  }
  async createMultipartUpload(key: string) {
    const parts = new Map<number, Uint8Array>();
    return {
      uploadPart: async (partNumber: number, value: Uint8Array) => {
        parts.set(partNumber, value.slice());
        return { partNumber, etag: String(partNumber) };
      },
      complete: async () => {
        const data = [...parts.entries()].sort(([a], [b]) => a - b).map(([, x]) => x),
          bytes = new Uint8Array(data.reduce((n, x) => n + x.length, 0));
        let off = 0;
        for (const p of data) {
          bytes.set(p, off);
          off += p.length;
        }
        await this.put(key, bytes);
      },
      abort: async () => {},
    };
  }
}
// Node unit tests pass no database. Workers tests pass the local D1 binding.
export function fakeEnv(db?: SqlDatabase): Env {
  return {
    DB: db,
    RAW: new MemoryBucket() as unknown as R2Bucket,
    TOKENS: {
      get: async () => null,
      put: async () => {},
      delete: async () => {},
    } as unknown as KVNamespace,
    ADMIN_API_KEY: 'test-admin',
    TOKEN_ENC_KEY: btoa('x'.repeat(32)),
    MAX_ACTIVE_RUNS: '5',
    MAX_ACCOUNT_RUNS: '2',
  } as unknown as Env;
}
export const sampleAccount: Account = {
  id: 'acct_test',
  kind: 'ads',
  amazon_id: '123',
  marketplace_id: 'ATVPDKIKX0DER',
  country_code: 'US',
  region: 'NA',
  business_key: 'test',
  currency_code: 'USD',
  source_timezone: 'America/Los_Angeles',
  name: 'Test',
  status: 'active',
  credentials_version: 1,
  lwa_client_id: null,
};
export const samplePlan: Plan = {
  version: 1,
  jobVersion: 1,
  mode: 'sync',
  window: { start: '2026-10-01', end: '2026-10-02' },
  asOf: '2026-10-03T12:00:00Z',
  timezone: 'America/Los_Angeles',
  generation: '1',
  target: '2026-10-02',
  partitionKind: 'day',
};
export async function insertAccount(env: Env, accountId = sampleAccount.id, kind = 'ads') {
  await run(
    env.DB,
    "INSERT OR IGNORE INTO control_accounts(id,kind,amazon_id,marketplace_id,business_key,country_code,region,currency_code,source_timezone,refresh_token_enc) VALUES(?,?,?,'ATVPDKIKX0DER','test','US','NA','USD','America/Los_Angeles','encrypted')",
    [accountId, kind, accountId],
  );
}
export async function activeRun(env: Env, job = 'ads_sp_campaign', generation = '1'): Promise<Run> {
  const runId = 'run_' + crypto.randomUUID().replaceAll('-', ''),
    db = env.DB;
  await run(db, 'INSERT OR IGNORE INTO control_pipeline_state(account_id,job) VALUES(?,?)', [
    sampleAccount.id,
    job,
  ]);
  const p = (await one<{ claim_version: number }>(
    db,
    'UPDATE control_pipeline_state SET claim_version=claim_version+1 WHERE account_id=? AND job=? RETURNING claim_version',
    [sampleAccount.id, job],
  ))!;
  const plan = { ...samplePlan, generation, partitionKind: getJob(job).partitionKind };
  await run(
    db,
    "INSERT INTO control_runs(id,account_id,job,work_key,attempt_number,plan,status,claim_version) VALUES(?,?,?,?,1,?,'running',?)",
    [runId, sampleAccount.id, job, runId, JSON.stringify(plan), p.claim_version],
  );
  await run(db, 'UPDATE control_pipeline_state SET active_run_id=? WHERE account_id=? AND job=?', [
    runId,
    sampleAccount.id,
    job,
  ]);
  return {
    id: runId,
    account_id: sampleAccount.id,
    job,
    root_run_id: runId,
    claim_version: p.claim_version,
    plan,
    status: 'running',
    attempt_number: 1,
  };
}
export async function staged(
  env: Env,
  r: Run,
  rows: Row[],
  part: import('../src/types').Part = { id: 'main' },
) {
  const sourceId = 'src_' + crypto.randomUUID().replaceAll('-', ''),
    rawKey = 'raw/' + sourceId + '/manifest.json',
    job = getJob(r.job),
    bodyKey = 'raw/' + sourceId + '/body';
  const raw: RawManifest = {
    version: 1,
    sourceId,
    accountId: r.account_id,
    job: r.job,
    plan: r.plan,
    part,
    rawKey: bodyKey,
    compression: 'none',
    format: job.format,
    capturedAt: r.plan.asOf,
    bytes: 0,
    checksum: '',
  };
  const path = job.jsonPaths?.[0]?.split('.')[1];
  const headers = rows[0] ? Object.keys(rows[0]) : Object.keys(job.columns);
  const quote = (v: unknown) => '"' + String(v ?? '').replaceAll('"', '""') + '"';
  const body =
    job.format === 'tsv'
      ? [
          headers.join('\t'),
          ...rows.map((row) => headers.map((h) => quote(row[h])).join('\t')),
        ].join('\n') + '\n'
      : JSON.stringify(path && path !== '*' ? { [path]: rows } : rows);
  raw.bytes = new TextEncoder().encode(body).length;
  raw.checksum = await sha256(body);
  await env.RAW.put(bodyKey, body);
  await env.RAW.put(rawKey, JSON.stringify(raw));
  await run(
    env.DB,
    "INSERT INTO control_run_sources(id,root_run_id,part_id,source_revision,part,fingerprint,status,raw_manifest_key,captured_at,checksum,deadline_at) VALUES(?,?,?,1,?,?,'archived',?,?,?,?)",
    [
      sourceId,
      r.root_run_id,
      part.id,
      JSON.stringify(part),
      await sha256(canonical(rows)),
      rawKey,
      raw.capturedAt,
      raw.checksum,
      raw.capturedAt,
    ],
  );
  const chunkKey = await makeChunks(env, rawKey, job, sampleAccount),
    manifest = await readManifest<import('../src/types').ChunkManifest>(env.RAW, chunkKey);
  for (const key of manifest.chunks) await stageChunk(env, r, sourceId, key);
  return {
    sources: [
      {
        id: sourceId,
        rawManifestKey: rawKey,
        chunkManifestKey: chunkKey,
        rows: manifest.rows,
        chunks: manifest.chunks,
      },
    ],
    complete: true,
  };
}
// Clears every table in dependency order, so tests in one file do not see each other's rows.
export async function resetDB(env: Env) {
  const db = env.DB;
  const tables = (
    await all<{ name: string }>(
      db,
      "SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite%' AND name NOT LIKE '\\_cf%' ESCAPE '\\' AND name NOT IN ('d1_migrations','control_generation','control_fence')",
    )
  ).map((t) => t.name);
  const first = [
    'staging_rows',
    'staging_parts',
    'control_partitions',
    'control_run_sources',
    'control_mart_state',
    'control_mart_queue',
    'control_api_budgets',
    'control_alerts',
    'control_studio_images',
  ];
  const last = ['control_runs', 'control_pipeline_state', 'control_requests', 'control_accounts'];
  const data = tables.filter((t) => !first.includes(t) && !last.includes(t));
  await batch(db, [
    ...first.map((t) => stmt(db, `DELETE FROM ${t}`)),
    stmt(db, 'UPDATE control_pipeline_state SET active_run_id=NULL'),
    ...[...data, ...last].map((t) => stmt(db, `DELETE FROM ${t}`)),
  ]);
}
