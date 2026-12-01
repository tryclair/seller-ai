import { randomUUID } from 'node:crypto';
import type { Duration, RunHandle, RunQueue, RunStatus, StepOptions, Steps } from '../types';
import type { NodeSql } from './sql';

// A durable runner on SQLite that stands in for Cloudflare Workflows on Node.
// - create() adds a queued platform_runs row.
// - The loop leases due runs and calls the run function with a Steps object.
// - step.do returns the saved result when the step already finished; otherwise it runs the step
//   (with its timeout and retries) and saves the result.
// - step.sleep saves a wake-up time, marks the run sleeping and stops it. The loop starts it again
//   from the top after that time; finished steps return their saved results. As on Workflows, a
//   sleep never throws into the run's code: its promise just never settles, and the runner drops
//   that attempt. (A thrown error would be caught by the run's own error handling.)
// - A lease that runs out (the process died) lets the run be picked up again.

const UNITS: Record<string, number> = {
  millisecond: 1,
  second: 1000,
  minute: 60_000,
  hour: 3_600_000,
  day: 86_400_000,
};
export function ms(d: Duration): number {
  if (typeof d === 'number') return d;
  const m = /^\s*(\d+(?:\.\d+)?)\s*(millisecond|second|minute|hour|day)s?\s*$/i.exec(d);
  if (!m) throw new Error(`Unknown duration: ${d}`);
  return Number(m[1]) * UNITS[m[2]!.toLowerCase()]!;
}
export function backoff(retries: NonNullable<StepOptions['retries']>, attempt: number) {
  const base = ms(retries.delay);
  if (retries.backoff === 'exponential') return base * 2 ** attempt;
  if (retries.backoff === 'linear') return base * (attempt + 1);
  return base;
}
const SUSPENDED = Symbol('suspended');
const iso = (t: number) => new Date(t).toISOString();
const STATUS: Record<string, RunStatus> = {
  queued: 'queued',
  running: 'running',
  sleeping: 'waiting',
  complete: 'complete',
  errored: 'errored',
};

export interface RunnerOptions {
  maxActive?: number;
  leaseMs?: number;
  tickMs?: number;
  clock?: () => number;
  wait?: (ms: number) => Promise<void>;
  onError?: (runId: string, error: unknown) => void;
}
type RunFn = (runId: string, steps: Steps) => Promise<unknown>;

export class NodeRunner implements RunQueue {
  readonly owner = randomUUID();
  private active = new Map<string, Promise<void>>();
  private timer?: ReturnType<typeof setInterval>;
  private stopped = false;
  private ticking?: Promise<void>;
  private readonly maxActive: number;
  private readonly leaseMs: number;
  private readonly clock: () => number;
  private readonly wait: (ms: number) => Promise<void>;
  constructor(
    private db: NodeSql,
    private fn: RunFn,
    private options: RunnerOptions = {},
  ) {
    this.maxActive = options.maxActive ?? 10;
    this.leaseMs = options.leaseMs ?? 120_000;
    this.clock = options.clock ?? Date.now;
    this.wait = options.wait ?? ((n) => new Promise((r) => setTimeout(r, n)));
  }
  private now() {
    return iso(this.clock());
  }

  async create(options: { id: string; params: { runId: string } }): Promise<RunHandle> {
    const at = this.now();
    try {
      await this.db
        .prepare(
          "INSERT INTO platform_runs(id,params,status,created_at,updated_at) VALUES(?,?,'queued',?,?)",
        )
        .bind(options.id, JSON.stringify(options.params), at, at)
        .run();
    } catch (error) {
      if (/UNIQUE|PRIMARY KEY/i.test(String(error)))
        throw new Error(`instance.already_exists: ${options.id}`);
      throw error;
    }
    queueMicrotask(() => void this.tick());
    return this.handle(options.id);
  }
  async get(id: string): Promise<RunHandle> {
    const row = await this.db.prepare('SELECT 1 FROM platform_runs WHERE id=?').bind(id).first();
    if (!row) throw new Error(`instance.not_found: ${id}`);
    return this.handle(id);
  }
  private handle(id: string): RunHandle {
    return {
      id,
      status: async () => {
        const row = await this.db
          .prepare('SELECT status,output,error FROM platform_runs WHERE id=?')
          .bind(id)
          .first<{ status: string; output: string | null; error: string | null }>();
        if (!row) return { status: 'unknown' };
        return {
          status: STATUS[row.status] ?? 'unknown',
          ...(row.output ? { output: JSON.parse(row.output) } : {}),
          ...(row.error ? { error: { name: 'Error', message: row.error } } : {}),
        };
      },
    };
  }

  start() {
    this.stopped = false;
    this.timer = setInterval(() => void this.tick(), this.options.tickMs ?? 1000);
    void this.tick();
  }
  // Stops taking runs and waits for the ones in progress, up to the given time.
  async stop(waitMs = 30_000) {
    this.stopped = true;
    if (this.timer) clearInterval(this.timer);
    await Promise.race([
      Promise.allSettled([...this.active.values()]),
      new Promise((r) => setTimeout(r, waitMs).unref()),
    ]);
  }
  async idle() {
    while (this.ticking || this.active.size)
      await Promise.allSettled([this.ticking, ...this.active.values()]);
  }

  // Leases due runs up to the limit and starts them.
  tick(): Promise<void> {
    if (this.stopped) return Promise.resolve();
    // One tick at a time. A caller during a tick waits for that tick.
    this.ticking ??= this.leaseDue().finally(() => (this.ticking = undefined));
    return this.ticking;
  }
  private async leaseDue() {
    const free = this.maxActive - this.active.size;
    if (free <= 0) return;
    const at = this.now();
    const due = await this.db
      .prepare(
        "SELECT id FROM platform_runs WHERE status='queued' OR (status='sleeping' AND wake_at<=?) OR (status='running' AND lease_until<?) ORDER BY coalesce(wake_at,created_at) LIMIT ?",
      )
      .bind(at, at, free + this.active.size)
      .all<{ id: string }>();
    for (const { id } of due.results) {
      if (this.active.size >= this.maxActive) break;
      if (this.active.has(id) || !(await this.lease(id))) continue;
      const done = this.execute(id).finally(() => {
        this.active.delete(id);
        if (!this.stopped) queueMicrotask(() => void this.tick());
      });
      this.active.set(id, done);
    }
  }
  private async lease(id: string) {
    const at = this.now();
    const { meta } = await this.db
      .prepare(
        "UPDATE platform_runs SET status='running',lease_until=?,lease_owner=?,wake_at=NULL,updated_at=? WHERE id=? AND (status='queued' OR (status='sleeping' AND wake_at<=?) OR (status='running' AND lease_until<?))",
      )
      .bind(iso(this.clock() + this.leaseMs), this.owner, at, id, at, at)
      .run();
    return meta.changes === 1;
  }
  private async execute(id: string) {
    const row = await this.db
      .prepare('SELECT params FROM platform_runs WHERE id=?')
      .bind(id)
      .first<{ params: string }>();
    const params = JSON.parse(row!.params) as { runId: string };
    // Keep the lease while the run works, so a long step is not taken over by another loop.
    const beat = setInterval(
      () =>
        void this.db
          .prepare(
            "UPDATE platform_runs SET lease_until=? WHERE id=? AND lease_owner=? AND status='running'",
          )
          .bind(iso(this.clock() + this.leaseMs), id, this.owner)
          .run()
          .catch(() => {}),
      Math.max(1000, this.leaseMs / 4),
    );
    let suspend!: () => void;
    const suspended = new Promise<typeof SUSPENDED>((r) => (suspend = () => r(SUSPENDED)));
    try {
      const output = await Promise.race([
        this.fn(params.runId, this.stepsFor(id, suspend)),
        suspended,
      ]);
      if (output === SUSPENDED) return;
      await this.finish(id, 'complete', JSON.stringify(output ?? null), null);
    } catch (error) {
      this.options.onError?.(id, error);
      await this.finish(
        id,
        'errored',
        null,
        String((error as Error)?.message ?? error).slice(0, 500),
      );
    } finally {
      clearInterval(beat);
    }
  }
  private finish(id: string, status: string, output: string | null, error: string | null) {
    return this.db
      .prepare(
        "UPDATE platform_runs SET status=?,output=?,error=?,lease_until=NULL,updated_at=? WHERE id=? AND lease_owner=? AND status='running'",
      )
      .bind(status, output, error, this.now(), id, this.owner)
      .run();
  }

  stepsFor(runId: string, suspend: () => void = () => {}): Steps {
    const db = this.db,
      runner = this;
    return {
      async do<T>(name: string, options: StepOptions, fn: () => Promise<T>): Promise<T> {
        const saved = await db
          .prepare(
            'SELECT result FROM platform_steps WHERE run_id=? AND name=? AND result IS NOT NULL',
          )
          .bind(runId, name)
          .first<{ result: string }>();
        if (saved) return JSON.parse(saved.result) as T;
        const limit = options.retries?.limit ?? 0;
        for (let attempt = 0; ; attempt++) {
          try {
            const value = await withTimeout(fn(), options.timeout);
            await db
              .prepare(
                'INSERT INTO platform_steps(run_id,name,result,attempts) VALUES(?,?,?,?) ON CONFLICT(run_id,name) DO UPDATE SET result=excluded.result,attempts=excluded.attempts',
              )
              .bind(runId, name, JSON.stringify(value ?? null), attempt + 1)
              .run();
            return value;
          } catch (error) {
            if (attempt >= limit || runner.stopped) throw error;
            await runner.wait(backoff(options.retries!, attempt));
          }
        }
      },
      async sleep(name: string, duration: Duration) {
        const row = await db
          .prepare('SELECT wake_at FROM platform_steps WHERE run_id=? AND name=?')
          .bind(runId, name)
          .first<{ wake_at: string | null }>();
        if (row?.wake_at && row.wake_at <= runner.now()) return;
        const wakeAt = row?.wake_at ?? iso(runner.clock() + ms(duration));
        await db.batch([
          db
            .prepare('INSERT OR IGNORE INTO platform_steps(run_id,name,wake_at) VALUES(?,?,?)')
            .bind(runId, name, wakeAt),
          db
            .prepare(
              "UPDATE platform_runs SET status='sleeping',wake_at=?,lease_until=NULL,updated_at=? WHERE id=? AND lease_owner=?",
            )
            .bind(wakeAt, runner.now(), runId, runner.owner),
        ]);
        suspend();
        return new Promise<void>(() => {});
      },
    };
  }

  // Drops finished runs and their steps after a while, like Workflows' retention.
  async sweep(olderThanMs = 7 * 86_400_000) {
    const before = iso(this.clock() - olderThanMs);
    await this.db.batch([
      this.db
        .prepare(
          "DELETE FROM platform_steps WHERE run_id IN (SELECT id FROM platform_runs WHERE status IN ('complete','errored') AND updated_at<?)",
        )
        .bind(before),
      this.db
        .prepare(
          "DELETE FROM platform_runs WHERE status IN ('complete','errored') AND updated_at<?",
        )
        .bind(before),
    ]);
  }
}

async function withTimeout<T>(work: Promise<T>, timeout?: Duration): Promise<T> {
  if (timeout === undefined) return work;
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      work,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error('Step timed out.')), ms(timeout));
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}
