import { Temporal } from '@js-temporal/polyfill';
import type { Plan, ReportJob, Window } from '../types';
export const addDays = (d: string, n: number) =>
  Temporal.PlainDate.from(d).add({ days: n }).toString();
export const localDate = (now: string, zone: string) =>
  Temporal.Instant.from(now).toZonedDateTimeISO(zone).toPlainDate().toString();
export function readyEnd(job: ReportJob, now: string, zone: string): string {
  let end = addDays(localDate(now, zone), 1 - Math.max(1, job.lagDays));
  if (job.partitionKind === 'week') {
    const d = Temporal.PlainDate.from(localDate(now, zone));
    end = d.subtract({ days: d.dayOfWeek % 7 }).toString();
  }
  return end;
}
export function floorDate(job: ReportJob, now: string, zone: string): string {
  let d = Temporal.PlainDate.from(localDate(now, zone)).subtract({ days: job.lookbackDays });
  if (job.partitionKind === 'week') d = d.add({ days: (7 - (d.dayOfWeek % 7)) % 7 });
  return d.toString();
}
export function nextScheduled(job: ReportJob, now: string, zone: string): string {
  let day = Temporal.Instant.from(now).toZonedDateTimeISO(zone).toPlainDate();
  for (let i = 0; i < 9; i++, day = day.add({ days: 1 })) {
    if (job.schedule === 'weekly' && day.dayOfWeek !== 1) continue;
    const at = day.toZonedDateTime({
      timeZone: zone,
      plainTime: Temporal.PlainTime.from(job.schedule === 'weekly' ? '03:00' : '02:00'),
    });
    if (Temporal.Instant.compare(at.toInstant(), Temporal.Instant.from(now)) > 0)
      return at.toInstant().toString();
  }
  throw new Error('No next schedule.');
}
export function partitionKeys(job: ReportJob, w: Window): string[] {
  if (job.partitionKind === 'snapshot') return ['current'];
  if (job.partitionKind === 'entity' || job.partitionKind === 'settlement') return [];
  const keys: string[] = [];
  for (let d = w.start; d < w.end; d = addDays(d, job.partitionKind === 'week' ? 7 : 1))
    keys.push(d);
  return keys;
}
export function chooseWindow(
  job: ReportJob,
  now: string,
  zone: string,
  covered: Set<string>,
  coverageStart?: string,
): { window: Window; mode: Plan['mode']; gaps: string[]; target?: string } | null {
  const end = readyEnd(job, now, zone),
    floor = floorDate(job, now, zone);
  if (job.partitionKind === 'snapshot' || job.partitionKind === 'entity')
    return {
      window: { start: localDate(now, zone), end: addDays(localDate(now, zone), 1) },
      mode: 'refresh',
      gaps: [],
    };
  const width = job.partitionKind === 'week' ? 7 : 1,
    gaps: string[] = [];
  for (let d = coverageStart ?? floor; d < floor; d = addDays(d, width))
    if (!covered.has(d)) gaps.push(d);
  for (let d = floor; d < end; d = addDays(d, width))
    if (!covered.has(d)) {
      let stop = addDays(d, Math.max(width, job.windowDays));
      if (stop > end) stop = end;
      for (let n = addDays(d, width); n < stop; n = addDays(n, width))
        if (covered.has(n)) {
          stop = n;
          break;
        }
      return { window: { start: d, end: stop }, mode: 'sync', gaps };
    }
  if (end <= floor) return null;
  const start =
    job.partitionKind === 'week'
      ? addDays(end, -7)
      : [floor, addDays(end, -job.refreshDays)].sort().at(-1)!;
  return {
    window: { start, end: [end, addDays(start, job.windowDays)].sort()[0]! },
    target: end,
    mode: 'refresh',
    gaps,
  };
}
