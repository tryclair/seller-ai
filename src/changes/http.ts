import type { Account, Env } from '../types';
import { amazonRequest } from '../amazon/request';
import { AppError } from '../errors';
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
// One user-approved call to Amazon. Waits briefly for the shared API budget and retries throttling,
// instead of failing a change the user is watching.
export async function changeRequest(
  env: Env,
  a: Account,
  provider: 'ads' | 'sp',
  operation: string,
  url: string,
  init: RequestInit,
): Promise<Response> {
  for (let attempt = 0; ; attempt++) {
    try {
      return await amazonRequest(env, a, null, provider, operation, url, init);
    } catch (error) {
      const retry =
        error instanceof AppError &&
        (error.code === 'rate_wait' || error.code === 'token_refreshed' || error.status === 429);
      if (!retry || attempt >= 5) throw error;
      await sleep(Math.min(((error as AppError).retryAfter || 1) * 1000, 4000));
    }
  }
}
