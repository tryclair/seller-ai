import type { Env, Run } from '../types';
import { assertClaim, claimFence } from '../db/control';
import { batch, one, stmt, now } from '../db/client';
import { AppError } from '../errors';
const GROUP_ROWS = 500,
  GROUP_BYTES = 512 * 1024;
export async function stageChunk(
  env: Env,
  r: Run,
  sourceId: string,
  chunkKey: string,
): Promise<number> {
  const obj = await env.RAW.get(chunkKey);
  if (!obj) throw new AppError('missing_chunk', 'Load chunk is missing.', 404);
  if (obj.size > 3 * 1024 * 1024)
    throw new AppError('chunk_too_large', 'Load chunk is too large.', 422);
  const text = await obj.text();
  if (text.length > 3 * 1024 * 1024)
    throw new AppError('chunk_too_large', 'Load chunk is too large.', 422);
  const lines = text.trim() ? text.trimEnd().split('\n') : [];
  const db = env.DB;
  await assertClaim(db, r);
  if (
    await one(db, 'SELECT 1 FROM staging_parts WHERE run_id=? AND source_id=? AND chunk_key=?', [
      r.id,
      sourceId,
      chunkKey,
    ])
  )
    return lines.length;
  const duplicate = new Set<string>();
  for (const line of lines) {
    const key = (JSON.parse(line) as { key: string }).key;
    if (duplicate.has(key))
      throw new AppError('duplicate_source_key', 'Source contains duplicate business keys.', 422);
    duplicate.add(key);
  }
  const statements = [
    claimFence(db, r),
    stmt(db, "UPDATE control_runs SET step='loading',heartbeat_at=? WHERE id=?", [now(), r.id]),
  ];
  // Rows travel as one JSON array per statement. Groups stay small for D1's value limits.
  for (let start = 0; start < lines.length;) {
    let end = start,
      bytes = 0;
    while (
      end < lines.length &&
      end - start < GROUP_ROWS &&
      bytes + lines[end]!.length <= GROUP_BYTES
    )
      bytes += lines[end++]!.length;
    if (end === start) end++;
    statements.push(
      stmt(
        db,
        `INSERT INTO staging_rows(run_id,source_id,row_key,partition_key,row_hash,payload)
   SELECT ?,?,j.value->>'$.key',j.value->>'$.partitionKey',j.value->>'$.hash',j.value->'$.row' FROM json_each(?) j`,
        [r.id, sourceId, '[' + lines.slice(start, end).join(',') + ']'],
      ),
    );
    start = end;
  }
  statements.push(
    stmt(db, 'INSERT INTO staging_parts(run_id,source_id,chunk_key,row_count) VALUES(?,?,?,?)', [
      r.id,
      sourceId,
      chunkKey,
      lines.length,
    ]),
  );
  try {
    await batch(db, statements);
  } catch (error) {
    if (/UNIQUE constraint failed: staging_rows/.test(String(error)))
      throw new AppError(
        'duplicate_source_key',
        'Source parts contain duplicate business keys.',
        422,
      );
    throw error;
  }
  return lines.length;
}
