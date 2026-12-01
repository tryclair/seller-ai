import type { Background } from '../platform/types';
import type { Env } from '../types';
import { all, one, stmt, now } from '../db/client';
import { equalSecret } from '../auth/crypto';
import { AppError, safeError } from '../errors';
import { jsonBody } from '../util';
import { addAccount, patchAccount, replaceToken } from './accounts';
import {
  requestKey,
  savedRequest,
  saveRequest,
  syncItems,
  retryItem,
  replayItems,
  parseRequest,
} from './requests';
import { executeQuery } from '../query/executor';
import { listTables, describeTable } from '../query/catalog';
import { dispatch } from '../control/dispatch';
import { getJob } from '../registry';
import { z } from 'zod';
import { signInLink } from '../ui/auth';
export const json = (body: unknown, status = 200) =>
  Response.json(body, {
    status,
    headers: { 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' },
  });
export async function handleHTTP(request: Request, env: Env, ctx: Background): Promise<Response> {
  try {
    const url = new URL(request.url),
      path = url.pathname,
      method = request.method,
      db = env.DB;
    if (path === '/health' && method === 'GET')
      return json({ name: 'sellerinfra', version: '0.1.0', status: 'ok' });
    // For container health checks: proves the database answers. Says nothing else.
    if (path === '/api/health' && method === 'GET') {
      await one(db, 'SELECT 1 AS ok');
      return json({ status: 'ok' });
    }
    if (
      !env.ADMIN_API_KEY ||
      !(await equalSecret(
        request.headers.get('authorization') ?? '',
        'Bearer ' + env.ADMIN_API_KEY,
      ))
    )
      throw new AppError('unauthorized', 'A valid admin API key is required.', 401);
    if (method === 'GET' && path === '/api/accounts')
      return json(await all(db, 'SELECT * FROM accounts ORDER BY id'));
    if (method === 'GET' && path === '/api/archives') {
      const job = getJob(url.searchParams.get('job') ?? '');
      return json({
        job: job.name,
        accounts: await all(db, 'SELECT * FROM accounts WHERE kind=? ORDER BY id', [
          job.accountKind,
        ]),
        manifests: (
          await all<{ id: string; account_id: string; generation: string }>(
            db,
            "SELECT id,account_id,plan->>'$.generation' AS generation FROM control_runs WHERE job=? AND status='ok' ORDER BY CAST(plan->>'$.generation' AS INTEGER),finished_at",
            [job.name],
          )
        ).map((r) => ({
          key: `windows/${r.account_id}/${job.name}/${r.id}.json`,
          generation: String(r.generation),
        })),
        partitions: await all(
          db,
          'SELECT * FROM control_partitions WHERE job=? ORDER BY account_id,partition_key',
          [job.name],
        ),
      });
    }
    if ((method === 'GET' || method === 'HEAD') && path === '/api/archive') {
      const key = url.searchParams.get('key') ?? '';
      if (!/^(raw|chunks|windows|plans)\/[a-zA-Z0-9_./-]+$/.test(key) || key.includes('..'))
        throw new AppError('invalid_archive_key', 'Invalid archive key.');
      const object = await env.RAW.get(key);
      if (!object) throw new AppError('missing_archive', 'Archive object was not found.', 404);
      return new Response(method === 'HEAD' ? null : object.body, {
        headers: {
          'content-type': 'application/octet-stream',
          'content-length': String(object.size),
          'cache-control': 'no-store',
        },
      });
    }
    if (method === 'GET' && path === '/api/sync/status') {
      const accountId = url.searchParams.get('accountId');
      return json({
        jobs: await all(
          db,
          'SELECT * FROM sync_status WHERE (? IS NULL OR account_id=?) ORDER BY account_id,job',
          [accountId, accountId],
        ),
        partitions: await all(
          db,
          'SELECT * FROM source_freshness WHERE (? IS NULL OR account_id=?) ORDER BY account_id,job,partition_key LIMIT 1000',
          [accountId, accountId],
        ),
        partitionLimit: 1000,
      });
    }
    const requestMatch = /^\/api\/requests\/(req_[a-f0-9]+)$/.exec(path);
    if (method === 'GET' && requestMatch) {
      const row = await one(
        db,
        'SELECT id,work_items,created_at FROM control_requests WHERE id=?',
        [requestMatch[1]],
      );
      return json(row ? parseRequest(row) : null);
    }
    if (method === 'GET' && path === '/api/tables') return json(await listTables(env));
    if (method === 'GET' && path === '/api/tables/describe')
      return json(await describeTable(env, url.searchParams.get('table') ?? ''));
    if (method === 'POST' && path === '/api/query') {
      const body = await jsonBody(request);
      return json(await executeQuery(env, z.string().parse(body.sql)));
    }
    // A one-time link that signs a browser in to the setup page. It is not saved with the request log.
    if (method === 'POST' && path === '/api/signin-link')
      return json(
        await signInLink(
          env,
          env.PUBLIC_URL ?? url.origin,
          url.searchParams
            .get('to')
            ?.match(/^(accounts|connect|data|memory|integrations|changes)$/)?.[0],
        ),
        201,
      );
    if ((method === 'POST' || method === 'PUT' || method === 'PATCH') && path.startsWith('/api/')) {
      const body = await jsonBody(request),
        key = await requestKey(request),
        old = await savedRequest(env, key, method, path, body);
      if (old?.safe_response)
        return json(old.safe_response, path.startsWith('/api/sync/') ? 202 : 200);
      let response: unknown,
        status = 200;
      if (method === 'POST' && path === '/api/accounts') {
        response = await addAccount(env, body);
        status = (response as { created: boolean }).created ? 201 : 200;
      } else if (method === 'PUT' && /^\/api\/accounts\/[^/]+\/token$/.test(path))
        response = await replaceToken(env, path.split('/')[3]!, body);
      else if (method === 'PATCH' && /^\/api\/accounts\/[^/]+$/.test(path))
        response = await patchAccount(env, path.split('/')[3]!, body);
      else if (method === 'PATCH' && /^\/api\/accounts\/[^/]+\/jobs\/[^/]+$/.test(path)) {
        const accountId = path.split('/')[3]!,
          job = getJob(path.split('/')[5]!),
          input = z.object({ enabled: z.boolean() }).strict().parse(body),
          enabled = input.enabled ? 1 : 0;
        if (input.enabled && job.blockedReason)
          throw new AppError('unverified_contract', job.blockedReason, 409);
        response = (
          await stmt(
            db,
            'UPDATE control_pipeline_state SET enabled=?,next_due_at=?,blocked_reason=CASE WHEN ? THEN NULL ELSE blocked_reason END,last_error=CASE WHEN ? THEN NULL ELSE last_error END WHERE account_id=? AND job=? RETURNING account_id,job,enabled',
            [enabled, now(), enabled, enabled, accountId, job.name],
          ).all()
        ).results[0];
      } else {
        let items;
        if (method === 'POST' && path === '/api/sync/run') items = await syncItems(env, body);
        else if (method === 'POST' && path === '/api/sync/replay')
          items = await replayItems(env, body);
        else if (method === 'POST' && /^\/api\/sync\/runs\/[^/]+\/retry$/.test(path))
          items = await retryItem(env, path.split('/')[4]!);
        else throw new AppError('not_found', 'Route was not found.', 404);
        response = await saveRequest(env, key, method, path, body, items);
        ctx.waitUntil(dispatch(env).catch(() => {}));
        return json(response, 202);
      }
      const saved = await saveRequest(env, key, method, path, body, [], response);
      ctx.waitUntil(dispatch(env).catch(() => {}));
      return json(saved, status);
    }
    throw new AppError('not_found', 'Route was not found.', 404);
  } catch (error) {
    if (error instanceof z.ZodError)
      return json(
        {
          error: {
            code: 'invalid_input',
            message: 'Input fields are invalid.',
            fields: error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })),
          },
        },
        400,
      );
    const safe = safeError(error);
    return json({ error: safe }, error instanceof AppError ? error.status : 500);
  }
}
