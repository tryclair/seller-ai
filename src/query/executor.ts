import { all } from '../db/client';
import type { Env, Row } from '../types';
import { AppError } from '../errors';
const MAX_ROWS = 1000,
  MAX_BYTES = 2 * 1024 * 1024;
// Tables readers never see. The views expose the safe columns. platform_ tables hold the Node
// host's run state and token cache.
export const PRIVATE_TABLE =
  /^(control_|staging_|platform_|_cf_)|^sqlite_(master|schema|temp_master|temp_schema|sequence|stat\d*)$|^d1_migrations$/i;
const WRITE_WORDS =
  /^(insert|update|delete|drop|alter|create|attach|detach|vacuum|reindex|pragma)$/i;
export function guardSQL(sql: string): string {
  if (typeof sql !== 'string' || sql.length > 90000)
    throw new AppError('invalid_sql', 'SQL is missing or too long.');
  // Drop comments and string literals, then look at the words that are left.
  const bare = sql
    .replace(/--[^\n]*|\/\*[\s\S]*?\*\//g, ' ')
    .replace(/'(?:[^']|'')*'/g, "''")
    .trim()
    .replace(/;\s*$/, '');
  if (bare.includes(';')) throw new AppError('invalid_sql', 'Use exactly one query.');
  if (!/^(select|with|values)\b/i.test(bare))
    throw new AppError('read_only', 'Only SELECT queries are allowed.');
  const words = bare.match(/[A-Za-z_][A-Za-z0-9_]*/g) ?? [];
  if (words.some((w) => WRITE_WORDS.test(w)))
    throw new AppError('read_only', 'Writes and schema commands are not allowed.');
  if (words.some((w) => PRIVATE_TABLE.test(w)))
    throw new AppError('read_denied', 'This table is outside the published tables.', 403);
  return sql.trim().replace(/;(\s*(?:(?:--[^\n]*(?:\n|$)|\/\*[\s\S]*?\*\/)\s*)*)$/, '$1');
}
function queryError(error: unknown) {
  const text = String(error);
  if (/too big|too large/i.test(text))
    return new AppError('result_too_large', 'A result value exceeds the output limit.', 413);
  if (/timeout|time limit|interrupt/i.test(text))
    return new AppError(
      'query_timeout',
      'Query timed out. Narrow the dates or use a daily view.',
      408,
    );
  if (
    /syntax error|no such|incomplete input|wrong number of arguments|ambiguous|misuse|circular|not allowed/i.test(
      text,
    )
  )
    return new AppError('invalid_sql', 'Check table names, field names, and SQL syntax.', 400);
  return error;
}
export async function executeQuery(env: Env, sql: string) {
  const safe = guardSQL(sql);
  let raw: [string[], ...unknown[][]];
  try {
    // The wrap keeps the statement a SELECT and caps the rows before they leave D1.
    raw = await env.DB.prepare(`SELECT * FROM (${safe}\n) AS si_q LIMIT ${MAX_ROWS + 1}`).raw({
      columnNames: true,
    });
  } catch (error) {
    throw queryError(error);
  }
  const [names, ...values] = raw,
    rows: Row[] = [];
  let bytes = 0,
    truncated = values.length > MAX_ROWS;
  for (const value of values.slice(0, MAX_ROWS)) {
    const row = Object.fromEntries(names.map((name, i) => [name, value[i]])),
      size = new TextEncoder().encode(JSON.stringify(row)).length;
    if (size > MAX_BYTES)
      throw new AppError(
        'result_too_large',
        'A result row exceeds 2 MiB. Select fewer fields.',
        413,
      );
    if (bytes + size > MAX_BYTES - 65536) {
      truncated = true;
      break;
    }
    bytes += size;
    rows.push(row);
  }
  const freshness = await all(
    env.DB,
    "SELECT account_id,job,min(source_captured_at) AS source_captured_at,max(published_at) AS published_at,sum(status='unavailable') AS unavailable_partitions FROM source_freshness GROUP BY account_id,job LIMIT 251",
  );
  const marts = await all(env.DB, 'SELECT * FROM mart_status LIMIT 251');
  const output = {
    columns: names.map((name) => ({ name })),
    rows,
    rowCount: rows.length,
    truncated,
    freshness: {
      scope: 'Deployment-wide source status; not inferred from arbitrary SQL filters.',
      sources: freshness.slice(0, 250),
      marts: marts.slice(0, 250),
      metadataTruncated: freshness.length > 250 || marts.length > 250,
    },
  };
  if (new TextEncoder().encode(JSON.stringify(output)).length > MAX_BYTES)
    throw new AppError(
      'result_too_large',
      'Result metadata exceeds the output limit. Narrow the query.',
      413,
    );
  return output;
}
