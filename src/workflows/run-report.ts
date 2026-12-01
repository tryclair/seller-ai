import type { Env, Part, Run, RawManifest } from '../types';
import type { Steps } from '../platform/types';
import { AppError, safeError } from '../errors';
import { run } from '../db/client';
import { failRun } from '../control/claims';
import { readManifest } from '../load/archive';
import { stageChunk } from '../load/stage';
import { publish, type Publication } from '../load/publish';
import * as service from './service';
import { getJob } from '../registry';

// One report run, as durable steps. Domain code lives in service.ts; this owns steps, retries and
// sleeps. Each host passes its own Steps: Cloudflare Workflows, or the Node runner. Step names
// must not change, so runs already in flight replay against their saved results.
export async function runReport(env: Env, runId: string, step: Steps) {
  let r: Run | undefined;
  const attempt = async <T>(name: string, fn: () => Promise<T>): Promise<T> => {
    for (let n = 0; n < 6; n++) {
      const saved = await step.do(
        `${name}_${n}`,
        { retries: { limit: 0, delay: '1 second' }, timeout: '15 minutes' },
        async () => {
          try {
            return JSON.stringify({ ok: true, value: await fn() });
          } catch (error) {
            const safe = safeError(error);
            return JSON.stringify({
              ok: false,
              error: {
                ...safe,
                after: error instanceof AppError ? error.retryAfter : Math.min(300, 2 ** n * 5),
              },
            });
          }
        },
      );
      const result = JSON.parse(saved) as {
        ok: boolean;
        value: T;
        error: { code: string; message: string; retryable: boolean; after: number };
      };
      if (result.ok) return result.value;
      if (!result.error.retryable || n === 5)
        throw new AppError(result.error.code, result.error.message, 502, result.error.retryable);
      await step.sleep(
        `${name}_wait_${n}`,
        `${Math.max(1, Math.min(result.error.after, 3600))} seconds`,
      );
    }
    throw new Error('Retry budget exhausted.');
  };
  try {
    const ctx = await attempt('context', async () => {
      const { r, a } = await service.context(env, runId);
      return { r, a };
    });
    r = ctx.r;
    if (r.status === 'ok') return { status: 'ok' };
    const { a } = ctx,
      job = getJob(r.job);
    if (r.plan.jobVersion !== job.version)
      throw new AppError(
        'contract_changed',
        'This job changed after the plan was saved. Start fresh work with the new contract.',
        409,
      );
    await attempt('begin', () => service.checkpoint(env, r!, 'discover'));
    const inputKey = await attempt('freeze_inputs', () => service.freezeInputs(env, r!, a, job));
    let inputs = await attempt('read_inputs', () =>
      readManifest<service.Inputs>(env.RAW, inputKey),
    );
    if (job.acquisition === 'pregenerated' && r.plan.mode !== 'replay' && !inputs.complete) {
      const parts: Part[] = [];
      let nextToken: string | undefined;
      const seen = new Set<string>();
      for (let page = 0; page < 100; page++) {
        const found = await attempt(`discover_${page}`, () =>
          service.discoverPage(env, r!, a, job, page, nextToken),
        );
        for (const part of found.parts)
          if (!seen.has(part.id)) {
            parts.push(part);
            seen.add(part.id);
          }
        nextToken = found.nextToken;
        if (!nextToken) break;
        if (page === 99)
          throw new AppError('discovery_limit', 'Report discovery exceeded 100 pages.', 422);
      }
      await attempt('save_discovery', () => service.saveDiscovery(env, inputKey, parts));
      inputs = { version: 1, parts, complete: true };
    }
    const publication: Publication = { sources: [], complete: true, inputKeys: inputs.inputKeys };
    const parts = [...inputs.parts];
    let portfolioNext: string | undefined;
    for (let i = 0; i < parts.length; i++) {
      const part = parts[i]!,
        prefix = `part_${i}`;
      let s = await attempt(`${prefix}_source`, () => service.sourceFor(env, r!, part));
      let rawKey: string;
      if (r.plan.mode === 'replay') {
        rawKey = String(part.request!.rawManifestKey);
        await attempt(`${prefix}_reuse`, async () => {
          const raw = await readManifest<RawManifest>(env.RAW, rawKey);
          await run(
            env.DB,
            "UPDATE control_run_sources SET status='archived',raw_manifest_key=?,captured_at=?,checksum=?,part=? WHERE id=?",
            [rawKey, raw.capturedAt, raw.checksum, JSON.stringify(raw.part), s.id],
          );
          return true;
        });
      } else {
        if (job.acquisition === 'report') {
          s = await attempt(`${prefix}_request`, () => service.requestSource(env, r!, a, job, s));
          for (let poll = 0; ; poll++) {
            const done = await attempt(`${prefix}_poll_${poll}`, () =>
              service.pollSource(env, r!, a, job, s),
            );
            if (done) break;
            await step.sleep(`${prefix}_pending_${poll}`, '2 minutes');
          }
        }
        rawKey = await attempt(`${prefix}_archive`, () =>
          service.downloadSource(env, r!, a, job, s, portfolioNext),
        );
        if (job.acquisition === 'direct') {
          const next = await attempt(`${prefix}_metadata`, () =>
            service.directMetadata(env, rawKey, job, part),
          );
          if (job.name === 'ads_portfolio' && next) {
            if (parts.length >= 100)
              throw new AppError('discovery_limit', 'Portfolio snapshot exceeded 100 pages.', 422);
            portfolioNext = next;
            parts.push({ id: `page_${i + 1}` });
          }
        }
      }
      const source = await attempt(`${prefix}_chunks`, () =>
        service.chunksFor(env, r!, a, job, s.id, rawKey),
      );
      for (let c = 0; c < source.chunks.length; c++)
        await attempt(`${prefix}_stage_${c}`, () => stageChunk(env, r!, s.id, source.chunks[c]!));
      publication.sources.push(source);
    }
    // The full expected source set is frozen before the publication transaction.
    publication.scopes = await attempt('publication_scopes', () =>
      service.publicationScopes(env, r!, job, publication),
    );
    const key = `windows/${r.account_id}/${r.job}/${r.id}.json`;
    await attempt('window_archive', async () => {
      await env.RAW.put(
        key,
        JSON.stringify({
          version: 1,
          accountId: r!.account_id,
          job: r!.job,
          plan: r!.plan,
          publication,
        } satisfies service.WindowArchive),
      );
      return key;
    });
    await attempt('mark_publish', () => service.mark(env, r!, 'publishing'));
    return await attempt('publish', () => publish(env, r!, publication, key));
  } catch (error) {
    if (r)
      await step.do(
        'record_failure',
        { retries: { limit: 5, delay: '10 seconds', backoff: 'exponential' } },
        async () => {
          await failRun(env.DB, r!, error);
          return true;
        },
      );
    const safe = safeError(error);
    throw new Error(`${safe.code}: ${safe.message}`);
  }
}
