import type { Account, ChunkManifest, Env, RawManifest, ReportJob, Row } from '../types';
import { jsonRows, tsvRows } from './parsers/stream';
import { readManifest } from './archive';
import { canonical, log, sha256 } from '../util';
import { AppError } from '../errors';
import { createHash } from 'node:crypto';
export async function makeChunks(
  env: Env,
  rawKey: string,
  job: ReportJob,
  account: Account,
): Promise<string> {
  const raw = await readManifest<RawManifest>(env.RAW, rawKey),
    manifestKey = `chunks/${raw.sourceId}/v${job.version}/manifest.json`;
  if (raw.version !== 1 || raw.job !== job.name || raw.accountId !== account.id)
    throw new AppError(
      'invalid_source',
      'Source manifest belongs to a different account or job.',
      422,
    );
  if (await env.RAW.head(manifestKey)) return manifestKey;
  const obj = await env.RAW.get(raw.rawKey);
  if (!obj) throw new AppError('missing_archive', 'Raw source file is missing.', 404);
  const hash = createHash('sha256');
  let rawBytes = 0,
    decodedBytes = 0;
  const started = Date.now();
  const checked = obj.body.pipeThrough(
    new TransformStream<Uint8Array, Uint8Array>({
      transform(bytes, controller) {
        hash.update(bytes);
        rawBytes += bytes.byteLength;
        controller.enqueue(bytes);
      },
      flush() {
        if (rawBytes !== raw.bytes || hash.digest('hex') !== raw.checksum)
          throw new AppError(
            'checksum_mismatch',
            'Saved source bytes do not match their manifest.',
            422,
          );
      },
    }),
  );
  const decoded =
    raw.compression === 'gzip'
      ? checked.pipeThrough(
          new DecompressionStream('gzip') as unknown as ReadableWritablePair<
            Uint8Array,
            Uint8Array
          >,
        )
      : checked;
  const body = decoded.pipeThrough(
    new TransformStream<Uint8Array, Uint8Array>({
      transform(bytes, controller) {
        decodedBytes += bytes.byteLength;
        if (
          decodedBytes > Number(env.MAX_DECODE_BYTES ?? 512 * 1024 * 1024) ||
          Date.now() - started > Number(env.MAX_DECODE_MS ?? 240000)
        )
          throw new AppError('decode_limit', 'Report exceeds the decode byte or time limit.', 422);
        controller.enqueue(bytes);
      },
    }),
  );
  const headers = [
    ...new Set([
      ...job.key,
      ...Object.entries(job.columns)
        .filter(([, column]) => column.required)
        .map(([name]) => name),
      ...(job.dateColumn && job.partitionKind === 'day' ? [job.dateColumn] : []),
    ]),
  ]
    .filter((k) => k !== 'source_line')
    .map((k) =>
      (job.name === 'sp_orders' && k === 'report_date'
        ? ['purchase_date']
        : (job.columns[k]?.source ?? [k])
      ).map((s) => s.replaceAll('-', '_')),
    );
  const rows =
    job.format === 'tsv' ? tsvRows(body, headers) : jsonRows(body, job.jsonPaths ?? ['$.*']);
  let lines: string[] = [],
    size = 0,
    count = 0, // source rows read, including check rows; the mapper's ordinal
    stored = 0; // rows written to chunks; publish compares this with the staged rows
  const chunks: string[] = [];
  const flush = async () => {
    if (!lines.length) return;
    const key = `chunks/${raw.sourceId}/v${job.version}/${chunks.length}.ndjson`;
    await env.RAW.put(key, lines.join(''), {
      httpMetadata: { contentType: 'application/x-ndjson' },
    });
    chunks.push(key);
    lines = [];
    size = 0;
  };
  try {
    for await (const value of rows) {
      const mapped = job.map(value, account, raw.plan, raw.part, count++);
      if (mapped === null) continue;
      const keyValues = job.key.map((k) => mapped[k]);
      const rowKey = await sha256(canonical(keyValues));
      let partitionKey = String(mapped[job.dateColumn ?? 'report_date'] ?? raw.plan.window.start);
      if (job.partitionKind === 'snapshot') partitionKey = 'current';
      if (job.partitionKind === 'week') partitionKey = raw.plan.window.start;
      if (job.partitionKind === 'settlement') partitionKey = String(mapped.settlement_id);
      if (job.partitionKind === 'entity') partitionKey = canonical([mapped.asin, mapped.domain]);
      if (
        job.dateColumn &&
        job.partitionKind === 'day' &&
        (partitionKey < raw.plan.window.start || partitionKey >= raw.plan.window.end)
      )
        throw new AppError(
          'outside_window',
          'Source returned a row outside the requested window.',
          422,
        );
      const line =
        JSON.stringify({
          key: rowKey,
          partitionKey,
          hash: await sha256(canonical(mapped)),
          row: mapped,
        }) + '\n';
      const n = new TextEncoder().encode(line).length;
      if (n > 1024 * 1024)
        throw new AppError('row_too_large', 'Mapped source row exceeds 1 MiB.', 422);
      if (size + n > 2 * 1024 * 1024) await flush();
      lines.push(line);
      stored++;
      size += n;
      if (lines.length >= 5000) await flush();
    }
    await flush();
  } catch (error) {
    if (error instanceof AppError) throw error;
    // Format problems already throw AppError above. Anything else here is a failed read of the
    // saved file or a failed write of its chunks (a dropped R2 stream, for example), so retry it
    // instead of blocking the job as a corrupt file. Log only the error name and row number.
    log('chunk_read_failed', {
      job: job.name,
      sourceId: raw.sourceId,
      row: count,
      error: (error as Error)?.name ?? typeof error,
    });
    throw new AppError(
      'source_read_failed',
      'Could not read the saved report. It will be retried.',
      503,
      true,
    );
  }
  if (job.partitionKind === 'settlement' && count === 0)
    throw new AppError(
      'missing_settlement_identity',
      'A settlement document must identify its stable settlement.',
      422,
    );
  const manifest: ChunkManifest = {
    version: 1,
    sourceId: raw.sourceId,
    chunks,
    rows: stored,
    rawManifestKey: rawKey,
  };
  await env.RAW.put(manifestKey, JSON.stringify(manifest));
  return manifestKey;
}
export interface StagedRow {
  key: string;
  partitionKey: string;
  hash: string;
  row: Row;
}
