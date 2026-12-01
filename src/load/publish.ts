import type { ColumnType, Counts, Env, ReportJob, Run } from '../types';
import { all, batch, named, one, list, now as isoNow, type DB } from '../db/client';
import { assertClaim, account, claimFence } from '../db/control';
import { getJob } from '../registry';
import { addDays, chooseWindow, nextScheduled, partitionKeys } from '../planner/windows';
import { ident } from '../util';
import { AppError } from '../errors';
export interface Publication {
  scopes?: string[];
  sources: {
    id: string;
    rawManifestKey: string;
    chunkManifestKey: string;
    rows: number;
    chunks: string[];
  }[];
  complete: boolean;
  inputKeys?: string[];
}
// SQL for one typed column read from a staged payload.
export function typed(column: string, type: ColumnType, payload = 's.payload') {
  const path = `'$.${column}'`;
  if (type === 'jsonb') return `${payload}->${path}`;
  if (type === 'bigint' || type === 'boolean') return `CAST(${payload}->>${path} AS INTEGER)`;
  if (type === 'numeric') return `CAST(${payload}->>${path} AS REAL)`;
  return `${payload}->>${path}`;
}
const strip = (key: string) => key.replace(/^scan:/, '');
export async function publish(
  env: Env,
  r: Run,
  publication: Publication,
  manifestKey: string,
): Promise<Counts> {
  if (!publication.complete)
    throw new AppError('incomplete_window', 'Source discovery has not completed.', 422);
  const db = env.DB;
  const current = await one(db, 'SELECT published_result FROM control_runs WHERE id=?', [r.id]);
  if (current?.published_result) return JSON.parse(String(current.published_result)) as Counts;
  const p = await assertClaim(db, r);
  const job = getJob(r.job),
    a = await account(db, r.account_id),
    now = isoNow();
  const sourceIds = publication.sources.map((s) => s.id);
  const expected = await all<{ id: string; status: string }>(
    db,
    'SELECT id,status FROM (SELECT id,status,row_number() OVER (PARTITION BY part_id ORDER BY source_revision DESC) AS rn FROM control_run_sources WHERE root_run_id=?) WHERE rn=1',
    [r.root_run_id],
  );
  if (
    expected.length !== sourceIds.length ||
    expected.some((s) => s.status !== 'archived' || !sourceIds.includes(s.id))
  )
    throw new AppError('incomplete_window', 'The complete source set has not been archived.', 422);
  for (const source of publication.sources) {
    const staged = await one<{ chunks: number; rows: number }>(
      db,
      'SELECT count(*) AS chunks,coalesce(sum(row_count),0) AS rows FROM staging_parts WHERE run_id=? AND source_id=?',
      [r.id, source.id],
    );
    if (Number(staged!.chunks) !== source.chunks.length || Number(staged!.rows) !== source.rows)
      throw new AppError('incomplete_window', 'A required source chunk is missing.', 422);
  }
  const count = await one<{ n: number }>(
    db,
    'SELECT count(*) AS n FROM staging_rows WHERE run_id=?',
    [r.id],
  );
  if (Number(count!.n) !== publication.sources.reduce((n, s) => n + s.rows, 0))
    throw new AppError(
      'incomplete_window',
      'Staged row count does not match source manifests.',
      422,
    );
  // Staged rows excluded from this publication: a losing settlement revision, or a protected scope.
  const excluded: { p: string; s?: string }[] = [];
  const values: Record<string, unknown> = {
    run: r.id,
    sources: list(sourceIds),
    account: r.account_id,
    job: r.job,
    generation: Number(r.plan.generation),
    now,
    get excluded() {
      return list(excluded);
    },
  };
  const ROWS = `s.run_id=$run AND s.source_id IN (SELECT value FROM json_each($sources))
   AND NOT EXISTS(SELECT 1 FROM json_each($excluded) x WHERE x.value->>'$.p'=s.partition_key AND (x.value->>'$.s' IS NULL OR x.value->>'$.s'=s.source_id))`;
  const read = <T = Record<string, unknown>>(sql: string, extra: Record<string, unknown> = {}) =>
    named(db, sql, { ...values, excluded: list(excluded), ...extra }).all<T>();
  const revisions: { partition_key: string; created_at: string; signature: string }[] = [];
  if (job.partitionKind === 'settlement') {
    // A settlement document revision replaces the full stable settlement, including repeated lines.
    const candidates = (
      await read<{
        partition_key: string;
        source_id: string;
        created_at: string | null;
        signature: string;
      }>(
        `SELECT DISTINCT s.partition_key,s.source_id,src.part->>'$.options.sourceCreatedAt' AS created_at,coalesce(src.checksum,src.raw_manifest_key) AS signature
     FROM staging_rows s JOIN control_run_sources src ON src.id=s.source_id WHERE ${ROWS}`,
      )
    ).results;
    if (candidates.some((c) => !c.created_at))
      throw new AppError(
        'missing_source_revision',
        'A settlement document has no source creation time.',
        422,
      );
    const groups = new Map<string, typeof candidates>();
    for (const c of candidates) {
      c.created_at = new Date(c.created_at!).toISOString();
      groups.set(c.partition_key, [...(groups.get(c.partition_key) ?? []), c]);
    }
    for (const [key, group] of groups) {
      const latest = group
          .map((c) => c.created_at!)
          .sort()
          .at(-1)!,
        winners = group.filter((c) => c.created_at === latest);
      if (new Set(winners.map((w) => w.signature)).size > 1)
        throw new AppError(
          'ambiguous_settlement_revision',
          'Different settlement documents have the same source time. No financial rows were replaced.',
          422,
        );
      const chosen = winners.map((w) => w.source_id).sort()[0]!;
      revisions.push({ partition_key: key, created_at: latest, signature: winners[0]!.signature });
      for (const c of group) if (c.source_id !== chosen) excluded.push({ p: key, s: c.source_id });
    }
  }
  if (
    (
      await read(
        `SELECT s.row_key FROM staging_rows s WHERE ${ROWS} GROUP BY s.row_key HAVING count(*)>1 LIMIT 1`,
      )
    ).results.length
  )
    throw new AppError('duplicate_source_key', 'Source parts overlap on a business key.', 422);
  let scopes = partitionKeys(job, r.plan.window);
  if (job.partitionKind === 'entity') scopes = publication.inputKeys ?? [];
  if (job.partitionKind === 'settlement') {
    scopes = (
      await read<{ partition_key: string }>(
        `SELECT DISTINCT s.partition_key FROM staging_rows s WHERE ${ROWS}`,
      )
    ).results.map((x) => x.partition_key);
    for (let d = r.plan.window.start; d < r.plan.window.end; d = addDays(d, 1))
      scopes.push('scan:' + d);
  }
  if (
    publication.scopes &&
    (new Set(publication.scopes).size !== scopes.length ||
      scopes.some((s) => !publication.scopes!.includes(s)))
  )
    throw new AppError(
      'incomplete_window',
      'Published scopes differ from the saved source scope set.',
      422,
    );
  let superseded = 0;
  if (job.partitionKind === 'settlement' && revisions.length) {
    const existing = await all<{
      partition_key: string;
      source_revision_at: string | null;
      source_checksum: string | null;
    }>(
      db,
      'SELECT partition_key,source_revision_at,source_checksum FROM control_partitions WHERE account_id=? AND job=? AND partition_key IN (SELECT value FROM json_each(?))',
      [r.account_id, r.job, list(revisions.map((x) => x.partition_key))],
    );
    const protectedScopes: string[] = [];
    for (const rev of revisions) {
      const owner = existing.find((e) => e.partition_key === rev.partition_key);
      if (!owner?.source_revision_at) continue;
      if (owner.source_revision_at === rev.created_at && owner.source_checksum !== rev.signature)
        throw new AppError(
          'ambiguous_settlement_revision',
          'A different financial document already owns this source time.',
          422,
        );
      if (owner.source_revision_at > rev.created_at) protectedScopes.push(rev.partition_key);
    }
    if (protectedScopes.length) {
      superseded = Number(
        (
          await read<{ n: number }>(
            `SELECT count(*) AS n FROM staging_rows s WHERE ${ROWS} AND s.partition_key IN (SELECT value FROM json_each($protected))`,
            { protected: list(protectedScopes) },
          )
        ).results[0]!.n,
      );
      for (const scope of protectedScopes) excluded.push({ p: scope });
      scopes = scopes.filter((scope) => !protectedScopes.includes(scope));
    }
  }
  values.scopes = list(scopes);
  if (
    await one(
      db,
      'SELECT 1 FROM control_partitions WHERE account_id=? AND job=? AND partition_key IN (SELECT value FROM json_each(?)) AND source_generation>? LIMIT 1',
      [r.account_id, r.job, list(scopes), Number(r.plan.generation)],
    )
  )
    throw new AppError('stale_replay', 'A newer source version already owns this scope.', 409);
  const table = ident(job.name),
    columns = Object.entries(job.columns),
    names = [
      'account_id',
      ...columns.map(([n]) => n),
      '_row_hash',
      '_loaded_at',
      '_partition_key',
      '_source_generation',
    ],
    selected = [
      '$account',
      ...columns.map(([n, c]) => typed(n, c.type)),
      's.row_hash',
      '$now',
      's.partition_key',
      '$generation',
    ];
  const keys = ['account_id', ...job.key],
    updates = names
      .filter((n) => !keys.includes(n))
      .map((n) => `${ident(n)}=excluded.${ident(n)}`)
      .join(','),
    sameKey = job.key
      .map((k) => `t.${ident(k)} IS ${typed(k, job.columns[k]!.type)}`)
      .join(' AND ');
  const inScope = `t.account_id=$account AND t._partition_key IN (SELECT value FROM json_each($scopes))`;
  const seen = Number(
    (await read<{ n: number }>(`SELECT count(*) AS n FROM staging_rows s WHERE ${ROWS}`))
      .results[0]!.n,
  );
  const changes = (
    await read<{ inserted: number; updated: number }>(
      `SELECT coalesce(sum(t.account_id IS NULL),0) AS inserted,coalesce(sum(t.account_id IS NOT NULL AND t._row_hash IS NOT s.row_hash),0) AS updated
   FROM staging_rows s LEFT JOIN ${table} t ON t.account_id=$account AND ${sameKey} WHERE ${ROWS}`,
    )
  ).results[0]!;
  const deleted =
    job.write === 'merge'
      ? 0
      : Number(
          (
            await read<{ n: number }>(
              `SELECT count(*) AS n FROM ${table} t WHERE ${inScope} AND NOT EXISTS(SELECT 1 FROM staging_rows s WHERE ${ROWS} AND ${sameKey})`,
            )
          ).results[0]!.n,
        );
  const inserted = Number(changes.inserted),
    updated = Number(changes.updated);
  const counts: Counts = {
    seen,
    inserted,
    updated,
    deleted,
    unchanged: seen - inserted - updated,
    ...(superseded ? { superseded } : {}),
  };
  const sources = await all<{ captured_at: string | null }>(
    db,
    'SELECT captured_at FROM control_run_sources WHERE id IN (SELECT value FROM json_each(?))',
    [list(sourceIds)],
  );
  const captured = sources.length
    ? new Date(Math.min(...sources.map((x) => +new Date(x.captured_at!)))).toISOString()
    : r.plan.asOf;
  // Coverage and the next window are decided from the ledger as it will be after this commit.
  const ledger = await all<{ partition_key: string; status: string }>(
    db,
    'SELECT partition_key,status FROM control_partitions WHERE account_id=? AND job=?',
    [r.account_id, r.job],
  );
  const width = job.partitionKind === 'week' ? 7 : 1,
    published = new Set(
      ledger.filter((x) => x.status === 'published').map((x) => strip(x.partition_key)),
    ),
    known = new Set(ledger.map((x) => strip(x.partition_key)));
  for (const scope of scopes) {
    published.add(strip(scope));
    known.add(strip(scope));
  }
  const coverageStart = (p.coverage_start as string | null) ?? undefined;
  let cursor = (p.cursor_end as string | null) ?? null;
  if (r.plan.mode === 'sync' && coverageStart)
    for (let d = coverageStart; published.has(d); d = addDays(d, width)) cursor = addDays(d, width);
  const next = chooseWindow(job, now, a.source_timezone, known, coverageStart);
  const isCycle = r.plan.mode !== 'replay' && r.plan.refreshCycle;
  const cycleNext = isCycle && r.plan.window.end < r.plan.target ? r.plan.window.end : null;
  const due = isCycle
    ? cycleNext
      ? now
      : nextScheduled(job, now, a.source_timezone)
    : p.refresh_next || next?.mode === 'sync'
      ? now
      : nextScheduled(job, now, a.source_timezone);
  const dirtyJobs = ['sp_orders', 'sp_returns', 'sp_settlements'];
  const statements = [claimFence(db, r)];
  const write = (sql: string, extra: Record<string, unknown> = {}) =>
    statements.push(named(db, sql, { ...values, excluded: list(excluded), ...extra }));
  if (dirtyJobs.includes(job.name))
    write(
      `INSERT INTO control_mart_queue(account_id,order_id) SELECT $account,order_id FROM (
   SELECT coalesce(s.payload->>'$.amazon_order_id',s.payload->>'$.order_id') AS order_id FROM staging_rows s
   WHERE ${ROWS} AND NOT EXISTS(SELECT 1 FROM ${table} t WHERE t.account_id=$account AND ${sameKey} AND t._row_hash=s.row_hash)
   UNION SELECT t.${ident(job.name === 'sp_orders' ? 'amazon_order_id' : 'order_id')} FROM ${table} t WHERE ${inScope}
   AND NOT EXISTS(SELECT 1 FROM staging_rows s WHERE ${ROWS} AND ${sameKey} AND t._row_hash=s.row_hash)) q WHERE order_id IS NOT NULL
   ON CONFLICT(account_id,order_id) DO UPDATE SET dirty_version=dirty_version+1,due_at=$now`,
    );
  if (job.write !== 'merge')
    write(
      `DELETE FROM ${table} WHERE rowid IN (SELECT t.rowid FROM ${table} t WHERE ${inScope} AND NOT EXISTS(SELECT 1 FROM staging_rows s WHERE ${ROWS} AND ${sameKey}))`,
    );
  write(
    `INSERT INTO ${table}(${names.map(ident).join(',')}) SELECT ${selected.join(',')} FROM staging_rows s WHERE ${ROWS}
   ON CONFLICT(${keys.map(ident).join(',')}) DO UPDATE SET ${updates} WHERE _row_hash IS NOT excluded._row_hash`,
  );
  write(
    `INSERT INTO control_partitions(account_id,job,partition_key,window_start,window_end,status,source_generation,raw_manifest_key,published_run_id,row_count,is_empty,source_captured_at,published_at,source_revision_at,source_checksum)
   SELECT $account,$job,u.value,$start,$end,'published',$generation,$manifest,$run,coalesce(c.n,0),coalesce(c.n,0)=0,$captured,$now,rev.value->>'$.created_at',rev.value->>'$.signature'
   FROM json_each($scopes) u
   LEFT JOIN (SELECT _partition_key,count(*) AS n FROM ${table} WHERE account_id=$account AND _partition_key IN (SELECT value FROM json_each($scopes)) GROUP BY _partition_key) c ON c._partition_key=u.value
   LEFT JOIN json_each($revisions) rev ON rev.value->>'$.partition_key'=u.value
   WHERE true
   ON CONFLICT(account_id,job,partition_key) DO UPDATE SET status='published',window_start=excluded.window_start,window_end=excluded.window_end,source_generation=excluded.source_generation,raw_manifest_key=excluded.raw_manifest_key,published_run_id=excluded.published_run_id,row_count=excluded.row_count,is_empty=excluded.is_empty,source_captured_at=excluded.source_captured_at,published_at=excluded.published_at,source_revision_at=excluded.source_revision_at,source_checksum=excluded.source_checksum,reason=NULL`,
    {
      start: r.plan.window.start,
      end: r.plan.window.end,
      manifest: manifestKey,
      captured,
      revisions: JSON.stringify(revisions),
    },
  );
  for (const sql of rollupSQL(job)) write(sql);
  write(
    "UPDATE control_runs SET status='ok',published_result=$result,finished_at=$now,step='published' WHERE id=$run",
    {
      result: JSON.stringify(counts),
    },
  );
  write(
    'UPDATE control_pipeline_state SET cursor_end=$cursor,active_run_id=NULL,next_due_at=$due,last_success_at=$now,last_refresh_at=CASE WHEN $replay THEN last_refresh_at ELSE $captured END,last_error=NULL,blocked_reason=NULL WHERE account_id=$account AND job=$job',
    { cursor, due, replay: r.plan.mode === 'replay' ? 1 : 0, captured },
  );
  if (isCycle)
    write(
      'UPDATE control_pipeline_state SET refresh_next=$next,refresh_target=CASE WHEN $next IS NULL THEN NULL ELSE refresh_target END,refresh_as_of=CASE WHEN $next IS NULL THEN NULL ELSE refresh_as_of END WHERE account_id=$account AND job=$job',
      { next: cycleNext },
    );
  // The staged copy has done its job once the window is published. A retried publish returns
  // the saved result, so it never needs these rows again.
  write('DELETE FROM staging_rows WHERE run_id=$run');
  write('DELETE FROM staging_parts WHERE run_id=$run');
  await batch(db, statements);
  return counts;
}
// Campaign reports feed the daily ad totals for their scopes.
function rollupSQL(job: ReportJob): string[] {
  if (!['ads_sp_campaign', 'ads_sb_campaign', 'ads_sd_campaign'].includes(job.name)) return [];
  const product = `'${job.name.split('_')[1]!.toUpperCase()}'`;
  return [
    `DELETE FROM agg_ads_daily WHERE account_id=$account AND report_date IN (SELECT value FROM json_each($scopes)) AND ad_product=${product}`,
    `INSERT INTO agg_ads_daily(account_id,report_date,ad_product,campaign_id,campaign,impressions,clicks,spend,sales,orders,units)
   SELECT account_id,report_date,${product},campaign_id,campaign,impressions,clicks,spend,sales,orders,units FROM ${ident(job.name)} WHERE account_id=$account AND report_date IN (SELECT value FROM json_each($scopes))`,
  ];
}
export type { DB };
