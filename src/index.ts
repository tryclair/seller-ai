import type { Env } from './types';
import { handleFetch, handleScheduled } from './app';
export { ReportRun } from './workflows/report-run';
// The Cloudflare host: D1, R2, KV and Workflows are bound to Env by wrangler.jsonc.
export default {
  fetch(request: Request, env: Env, ctx: ExecutionContext) {
    return handleFetch(request, env, ctx);
  },
  scheduled(_event: ScheduledController, env: Env, ctx: ExecutionContext) {
    ctx.waitUntil(handleScheduled(env));
  },
} satisfies ExportedHandler<Env>;
