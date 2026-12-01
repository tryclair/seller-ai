import { handleFetch, handleScheduled } from './app';
import { withCloudflareDefaults, type CloudflareEnv } from './platform/cloudflare';
export { ReportRun } from './workflows/report-run';
// The Cloudflare host: D1, R2, KV and Workflows are bound to Env by wrangler.jsonc.
export default {
  fetch(request: Request, env: CloudflareEnv, ctx: ExecutionContext) {
    return handleFetch(request, withCloudflareDefaults(env), ctx);
  },
  scheduled(_event: ScheduledController, env: CloudflareEnv, ctx: ExecutionContext) {
    ctx.waitUntil(handleScheduled(withCloudflareDefaults(env)));
  },
} satisfies ExportedHandler<CloudflareEnv>;
