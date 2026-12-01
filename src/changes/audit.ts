import type { Account, Env } from '../types';
import { localDate } from '../planner/windows';
import { appendLog } from '../memory';
import type { ItemResult, StoredItem } from './types';
// The audit trail of changes on Amazon: one JSON file per change set in R2, under
// changes/<account id>/<day proposed>/<set id>.json. The engine writes it, never Claude, and only
// ever adds events. Memory gets just a pointer to the file when a set changes Amazon.
export type Via = 'claude' | 'setup page';
type Event =
  | { event: 'proposed'; via: Via; items: StoredItem[] }
  | { event: 'applied'; via: Via; status: string; results: ItemResult[] }
  | { event: 'discarded'; via: Via }
  | { event: 'undo_proposed'; via: Via; undoSetId: string };
type SetInfo = {
  id: string;
  createdAt: string;
  title: string;
  reason: string;
  undoOf?: string | null;
};
export const auditPath = (a: Account, id: string, createdAt: string) =>
  `changes/${a.id}/${localDate(createdAt, a.source_timezone)}/${id}.json`;
export async function audit(env: Env, a: Account, set: SetInfo, event: Event) {
  const key = auditPath(a, set.id, set.createdAt);
  try {
    const current = await env.RAW.get(key);
    const record = current
      ? ((await current.json()) as { events: unknown[] })
      : {
          id: set.id,
          accountId: a.id,
          account: `${a.name ?? a.business_key} · ${a.kind} · ${a.country_code}`,
          currency: a.currency_code,
          title: set.title,
          reason: set.reason,
          undoOf: set.undoOf ?? null,
          events: [] as unknown[],
        };
    record.events.push({ at: new Date().toISOString(), ...event });
    await env.RAW.put(key, JSON.stringify(record, null, 2) + '\n', {
      httpMetadata: { contentType: 'application/json' },
    });
    // A set that reached Amazon leaves one line in the day's log, pointing here.
    if (event.event === 'applied' && event.results.some((r) => r.ok))
      await appendLog(env, a.id, `Bulk change applied on Amazon. Audit: ${key}`);
  } catch (error) {
    // The change itself is already recorded in the database; a missed audit write must not undo it.
    console.error('change audit write failed', set.id, (error as Error).name);
  }
  return key;
}
