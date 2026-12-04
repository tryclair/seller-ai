import type {
  Account,
  ChunkManifest,
  Env,
  Part,
  Plan,
  RawManifest,
  ReportJob,
  Run,
} from '../types';
import { all, batch, one, run as exec, stmt, now } from '../db/client';
import { account, run, assertClaim, claimFence } from '../db/control';
import { getJob } from '../registry';
import { id, canonical, sha256 } from '../util';
import { AppError } from '../errors';
import {
  spRequest,
  listSpReports,
  createSpReport,
  getSpReport,
  getSpDocument,
} from '../amazon/sp-client';
import { adsRequest, createAdsReport, getAdsReport, portfolioPage } from '../amazon/ads-client';
import { keepaProducts } from '../amazon/keepa-client';
import { catalogItems, CATALOG_BATCH, CATALOG_MAX_PARTS } from '../amazon/sp-catalog';
import { marketplace } from '../amazon/marketplaces';
import { archive, readManifest } from '../load/archive';
import { makeChunks } from '../load/chunks';
import type { Publication } from '../load/publish';
import { addDays, partitionKeys } from '../planner/windows';

export interface Inputs {
  version: 1;
  parts: Part[];
  inputKeys?: string[];
  complete: boolean;
}
export interface WindowArchive {
  version: 1;
  accountId: string;
  job: string;
  plan: Plan;
  publication: Publication;
}
export interface Source {
  id: string;
  part: Part;
  report_id: string | null;
  document_id: string | null;
  status: string;
  raw_manifest_key: string | null;
  chunk_manifest_key: string | null;
  deadline_at: string;
  source_revision: number;
}
const parseSource = (row: Record<string, unknown>): Source => ({
  ...(row as unknown as Source),
  part: typeof row.part === 'string' ? JSON.parse(row.part) : row.part,
});
const source = async (env: Env, id: string) =>
  parseSource((await one(env.DB, 'SELECT * FROM control_run_sources WHERE id=?', [id]))!);
export async function context(env: Env, runId: string) {
  const r = await run(env.DB, runId);
  return { r, a: await account(env.DB, r.account_id), job: getJob(r.job) };
}
// Status reads this. It is informational; the claim check at publish is the real fence.
export const mark = (env: Env, r: Run, step: string) =>
  exec(env.DB, 'UPDATE control_runs SET step=?,heartbeat_at=? WHERE id=?', [step, now(), r.id]);
export async function checkpoint(env: Env, r: Run, phase: string) {
  await assertClaim(env.DB, r);
  const at = now();
  await batch(env.DB, [
    claimFence(env.DB, r),
    stmt(
      env.DB,
      "UPDATE control_runs SET status='running',step=?,started_at=coalesce(started_at,?),heartbeat_at=? WHERE id=?",
      [phase, at, at, r.id],
    ),
  ]);
}
export function asinBatches(asins: string[], maxChars = 190): string[][] {
  const batches: string[][] = [];
  let batch: string[] = [];
  for (const asin of [...new Set(asins)].sort()) {
    if (!/^[A-Z0-9]{10}$/.test(asin))
      throw new AppError('invalid_asin', 'Source contains an invalid ASIN.', 422);
    if ([...batch, asin].join(' ').length > maxChars) {
      batches.push(batch);
      batch = [];
    }
    batch.push(asin);
  }
  if (batch.length) batches.push(batch);
  return batches;
}
export async function freezeInputs(env: Env, r: Run, a: Account, job: ReportJob): Promise<string> {
  const key = `plans/${r.root_run_id}/inputs.json`;
  if (await env.RAW.head(key)) return key;
  let parts: Part[] = [{ id: 'main' }],
    inputKeys: string[] | undefined;
  if (r.plan.mode === 'replay') {
    const saved = await readManifest<WindowArchive>(env.RAW, r.plan.replayManifest!);
    parts = saved.publication.sources.map((s) => ({
      id: s.id,
      request: { replaySource: s.id, rawManifestKey: s.rawManifestKey },
    }));
    inputKeys = saved.publication.inputKeys;
  } else if (job.name === 'vc_sales')
    parts = ['MANUFACTURING', 'SOURCING'].map((view) => ({
      id: view.toLowerCase(),
      distributorView: view,
      options: { distributorView: view },
    }));
  else if (job.name === 'sp_search_query_performance') {
    const asins = (
      await all<{ asin: string }>(
        env.DB,
        'SELECT DISTINCT asin1 AS asin FROM sp_listings WHERE account_id=? AND asin1 IS NOT NULL ORDER BY asin1',
        [a.id],
      )
    ).map((x) => String(x.asin));
    if (!asins.length)
      throw new AppError('source_not_ready', 'Listings have no ASINs yet.', 409, true);
    parts = asinBatches(asins).map((batch, i) => ({
      id: `asins_${i}`,
      asins: batch,
      options: { asin: batch.join(' ') },
    }));
  } else if (job.name === 'sp_catalog_items') {
    // Every listed ASIN not fetched in the last 7 days, 20 per catalog call. A large catalog is
    // spread over several runs so one run stays under the part limit.
    const asins = (
      await all<{ asin: string }>(
        env.DB,
        `SELECT DISTINCT l.asin1 AS asin FROM sp_listings l
         LEFT JOIN control_partitions p ON p.account_id=l.account_id AND p.job=? AND p.partition_key=json_array(l.asin1,?)
         WHERE l.account_id=? AND l.asin1 IS NOT NULL AND l.asin1<>''
           AND (p.source_captured_at IS NULL OR p.source_captured_at < ?)
         ORDER BY p.source_captured_at IS NOT NULL, l.asin1 LIMIT ?`,
        [
          job.name,
          a.marketplace_id,
          a.id,
          new Date(+new Date(r.plan.asOf) - 7 * 86400000).toISOString(),
          CATALOG_BATCH * CATALOG_MAX_PARTS,
        ],
      )
    ).map((x) => String(x.asin));
    inputKeys = asins.map((asin) => canonical([asin, a.marketplace_id]));
    parts = [];
    for (let i = 0; i < asins.length; i += CATALOG_BATCH)
      parts.push({
        id: `catalog_${i / CATALOG_BATCH}`,
        asins: asins.slice(i, i + CATALOG_BATCH),
        options: { marketplace: a.marketplace_id },
      });
  } else if (job.provider === 'keepa') {
    const domain = marketplace(a.country_code).keepaDomain;
    if (!domain)
      throw new AppError('unsupported_marketplace', 'Keepa does not support this country.', 409);
    const asins = (
      await all<{ asin: string }>(
        env.DB,
        'SELECT DISTINCT asin FROM ads_sp_advertised_product WHERE account_id=? AND asin IS NOT NULL ORDER BY asin',
        [a.id],
      )
    ).map((x) => String(x.asin));
    const ledgers = await all<{ partition_key: string; source_captured_at: string | null }>(
      env.DB,
      'SELECT partition_key,source_captured_at FROM control_partitions WHERE account_id=? AND job=?',
      [a.id, job.name],
    );
    const stale = new Map(
      ledgers.map((x) => [String(x.partition_key), +new Date(x.source_captured_at ?? 0)]),
    );
    const chosen = asins.filter(
      (asin) =>
        !stale.has(canonical([asin, String(domain)])) ||
        stale.get(canonical([asin, String(domain)]))! < +new Date(r.plan.asOf) - 7 * 86400000,
    );
    inputKeys = chosen.map((asin) => canonical([asin, String(domain)]));
    parts = [];
    for (let i = 0; i < chosen.length; i += 20)
      parts.push({
        id: `products_${i / 20}`,
        asins: chosen.slice(i, i + 20),
        options: { domain: String(domain) },
      });
  }
  if (parts.length > 500)
    throw new AppError(
      'input_limit',
      'This window needs more than 500 source parts. Split the account workload before running.',
      422,
    );
  const inputs: Inputs = {
    version: 1,
    parts,
    inputKeys,
    complete: job.acquisition !== 'pregenerated',
  };
  await env.RAW.put(key, JSON.stringify(inputs));
  return key;
}
export async function saveDiscovery(env: Env, key: string, parts: Part[]) {
  await env.RAW.put(key, JSON.stringify({ version: 1, parts, complete: true } satisfies Inputs));
  return key;
}
export async function discoverPage(
  env: Env,
  r: Run,
  a: Account,
  job: ReportJob,
  page: number,
  nextToken?: string,
) {
  const key = `plans/${r.root_run_id}/discovery/${page}.json`;
  if (await env.RAW.head(key))
    return readManifest<{ parts: Part[]; nextToken?: string }>(env.RAW, key);
  const result = await listSpReports(env, a, r, job, nextToken);
  const value = {
    parts: (result.reports ?? []).map((s) => ({
      id: s.reportId,
      reportId: s.reportId,
      documentId: s.reportDocumentId,
      options: { sourceCreatedAt: s.createdTime },
    })),
    nextToken: result.nextToken,
  };
  await env.RAW.put(key, JSON.stringify(value));
  return value;
}
export async function sourceFor(env: Env, r: Run, part: Part): Promise<Source> {
  const db = env.DB;
  await assertClaim(db, r);
  const last = await one(
    db,
    'SELECT * FROM control_run_sources WHERE root_run_id=? AND part_id=? ORDER BY source_revision DESC LIMIT 1',
    [r.root_run_id, part.id],
  );
  if (last && last.status !== 'failed') return parseSource(last);
  if (!part.request && r.plan.mode !== 'replay') {
    const job = getJob(r.job),
      a = await account(db, r.account_id);
    part = {
      ...part,
      request:
        job.acquisition === 'report'
          ? job.provider === 'ads'
            ? adsRequest(job, r.plan)
            : spRequest(a, r, job, part)
          : { acquisition: job.acquisition, reportId: part.reportId },
    };
  }
  const sourceId = id('src');
  const [, inserted] = await batch(db, [
    claimFence(db, r),
    stmt(
      db,
      `INSERT INTO control_run_sources(id,root_run_id,part_id,source_revision,part,fingerprint,status,report_id,document_id,deadline_at)
   VALUES(?,?,?,?,?,?,'planned',?,?,?) RETURNING *`,
      [
        sourceId,
        r.root_run_id,
        part.id,
        Number(last?.source_revision ?? 0) + 1,
        JSON.stringify(part),
        await sha256(canonical(part)),
        part.reportId ?? null,
        part.documentId ?? null,
        new Date(Date.now() + 6 * 3600000).toISOString(),
      ],
    ),
  ]);
  return parseSource(inserted!.results[0]!);
}
export async function requestSource(env: Env, r: Run, a: Account, job: ReportJob, s: Source) {
  const fresh = await source(env, s.id);
  if (fresh.report_id || fresh.raw_manifest_key) return fresh;
  const reportId =
    job.provider === 'ads'
      ? await createAdsReport(env, a, r, job)
      : await createSpReport(env, a, r, job, s.part);
  await exec(env.DB, "UPDATE control_run_sources SET report_id=?,status='requested' WHERE id=?", [
    reportId,
    s.id,
  ]);
  await mark(env, r, 'waiting_for_amazon');
  return { ...fresh, report_id: reportId, status: 'requested' };
}
export async function pollSource(env: Env, r: Run, a: Account, job: ReportJob, s: Source) {
  const fresh = await source(env, s.id);
  if (fresh.raw_manifest_key || fresh.document_id) return true;
  if (+new Date(fresh.deadline_at) < Date.now())
    throw new AppError(
      'report_timeout',
      'Amazon report did not finish within six hours.',
      504,
      true,
    );
  const result =
    job.provider === 'ads'
      ? await getAdsReport(env, a, r, fresh.report_id!)
      : await getSpReport(env, a, r, fresh.report_id!);
  const state = 'status' in result ? result.status : result.processingStatus;
  if (['FAILED', 'FATAL', 'CANCELLED'].includes(state)) {
    await exec(env.DB, "UPDATE control_run_sources SET status='failed' WHERE id=?", [s.id]);
    throw new AppError(
      state === 'CANCELLED' ? 'source_cancelled' : 'report_failed',
      'Amazon could not produce this report.',
      502,
      true,
    );
  }
  if (!['COMPLETED', 'SUCCESS', 'DONE'].includes(state)) {
    await mark(env, r, 'waiting_for_amazon');
    return false;
  }
  await exec(
    env.DB,
    "UPDATE control_run_sources SET status='ready',document_id=coalesce(?,document_id) WHERE id=?",
    ['reportDocumentId' in result ? result.reportDocumentId : null, s.id],
  );
  return true;
}
export async function downloadSource(
  env: Env,
  r: Run,
  a: Account,
  job: ReportJob,
  s: Source,
  nextToken?: string,
) {
  const fresh = await source(env, s.id);
  if (fresh.raw_manifest_key) return fresh.raw_manifest_key;
  await mark(env, r, 'downloading');
  let response: Response,
    compression: 'gzip' | 'none' = 'none';
  if (job.name === 'ads_portfolio') response = await portfolioPage(env, a, r, nextToken);
  else if (job.provider === 'keepa') response = await keepaProducts(env, a, r, s.part);
  else if (job.name === 'sp_catalog_items') response = await catalogItems(env, a, r, s.part);
  else {
    let url: string;
    if (job.provider === 'ads') {
      const result = await getAdsReport(env, a, r, fresh.report_id!);
      if (!result.url)
        throw new AppError('source_not_ready', 'Report download is not ready.', 409, true);
      url = result.url;
      compression = 'gzip';
    } else {
      const result = await getSpDocument(env, a, r, fresh.document_id!);
      url = result.url;
      compression = result.compressionAlgorithm === 'GZIP' ? 'gzip' : 'none';
    }
    const target = new URL(url);
    if (target.protocol !== 'https:')
      throw new AppError('invalid_download', 'Report download requires HTTPS.', 422);
    response = await fetch(url, { signal: AbortSignal.timeout(120000) });
    // Fetch can transparently decode an HTTP Content-Encoding header.
    if (response.headers.get('content-encoding') === 'gzip') compression = 'none';
  }
  const capturedAt = new Date().toISOString();
  const key = await archive(env, s.id, response, {
    sourceId: s.id,
    accountId: a.id,
    job: job.name,
    plan: r.plan,
    part: s.part,
    compression,
    format: job.format,
    capturedAt,
  });
  const raw = await readManifest<RawManifest>(env.RAW, key);
  await exec(
    env.DB,
    "UPDATE control_run_sources SET status='archived',raw_manifest_key=?,captured_at=?,checksum=?,byte_count=? WHERE id=?",
    [key, raw.capturedAt, raw.checksum, raw.bytes, s.id],
  );
  return key;
}
export async function directMetadata(env: Env, rawKey: string, job: ReportJob, part: Part) {
  const raw = await readManifest<RawManifest>(env.RAW, rawKey),
    obj = await env.RAW.get(raw.rawKey);
  if (!obj || obj.size > 16 * 1024 * 1024)
    throw new AppError('page_too_large', 'Direct API page exceeds 16 MiB.', 422);
  const body = await obj.json<{
    nextToken?: string;
    products?: { asin: string; domainId?: number }[];
  }>();
  if (job.provider === 'keepa') {
    // Keepa names the marketplace domainId on each product.
    const found = new Set((body.products ?? []).map((p) => p.asin));
    if (
      part.asins!.some((asin) => !found.has(asin)) ||
      found.size !== part.asins!.length ||
      body.products!.some((p) => String(p.domainId) !== part.options?.domain)
    )
      throw new AppError(
        'incomplete_products',
        'Keepa omitted a requested ASIN. Previous data was kept.',
        422,
      );
  }
  return body.nextToken ?? null;
}
export async function publicationScopes(
  env: Env,
  r: Run,
  job: ReportJob,
  publication: Publication,
) {
  if (job.partitionKind === 'entity') return publication.inputKeys ?? [];
  const scopes = new Set(partitionKeys(job, r.plan.window));
  if (job.partitionKind === 'settlement') {
    const rows = await all<{ partition_key: string }>(
      env.DB,
      'SELECT DISTINCT partition_key FROM staging_rows WHERE run_id=?',
      [r.id],
    );
    for (const row of rows) scopes.add(String(row.partition_key));
    for (let d = r.plan.window.start; d < r.plan.window.end; d = addDays(d, 1))
      scopes.add('scan:' + d);
  }
  return [...scopes].sort();
}
export async function chunksFor(
  env: Env,
  r: Run,
  a: Account,
  job: ReportJob,
  sourceId: string,
  rawKey: string,
) {
  await mark(env, r, 'parsing');
  const key = await makeChunks(env, rawKey, job, a),
    manifest = await readManifest<ChunkManifest>(env.RAW, key);
  await exec(env.DB, 'UPDATE control_run_sources SET chunk_manifest_key=?,row_count=? WHERE id=?', [
    key,
    manifest.rows,
    sourceId,
  ]);
  return {
    id: sourceId,
    rawManifestKey: rawKey,
    chunkManifestKey: key,
    rows: manifest.rows,
    chunks: manifest.chunks,
  };
}
