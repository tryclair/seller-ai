import type { DB } from './client';
import { one, fence } from './client';
import type { Account, Run } from '../types';
import { AppError } from '../errors';
export const parseRun = (row: Record<string, unknown>): Run => ({
  ...(row as unknown as Run),
  plan: typeof row.plan === 'string' ? JSON.parse(row.plan) : row.plan,
  root_run_id: (row.root_run_id as string | null) ?? (row.id as string),
});
export async function account(db: DB, id: string): Promise<Account> {
  const a = await one<Account>(
    db,
    'SELECT id,kind,amazon_id,marketplace_id,business_key,country_code,region,currency_code,source_timezone,name,status,credentials_version,lwa_client_id FROM control_accounts WHERE id=?',
    [id],
  );
  if (!a) throw new AppError('account_not_found', 'Account not found.', 404);
  return a;
}
export async function run(db: DB, id: string): Promise<Run> {
  const r = await one(db, 'SELECT * FROM control_runs WHERE id=?', [id]);
  if (!r) throw new AppError('run_not_found', 'Run not found.', 404);
  return parseRun(r);
}
// The claim is current while the state row still names this attempt and its version.
const CLAIM =
  "EXISTS(SELECT 1 FROM control_pipeline_state p JOIN control_accounts a ON a.id=p.account_id WHERE p.account_id=? AND p.job=? AND p.active_run_id=? AND p.claim_version=? AND a.status='active')";
export const claimFence = (db: DB, r: Run) =>
  fence(db, CLAIM, [r.account_id, r.job, r.id, r.claim_version]);
export async function assertClaim(db: DB, r: Run) {
  const state = await one(
    db,
    'SELECT p.*,a.status AS account_status FROM control_pipeline_state p JOIN control_accounts a ON a.id=p.account_id WHERE p.account_id=? AND p.job=?',
    [r.account_id, r.job],
  );
  if (
    !state ||
    state.active_run_id !== r.id ||
    Number(state.claim_version) !== Number(r.claim_version)
  )
    throw new AppError('stale_claim', 'This attempt no longer owns the job.', 409);
  if (state.account_status !== 'active')
    throw new AppError('account_blocked', 'Account is paused or needs a new token.', 409);
  return state;
}
