import type { Account, Env, Part, ReportJob, Run } from '../types';
import { spHost } from './marketplaces';
import { amazonRequest } from './request';
import { Temporal } from '@js-temporal/polyfill';
import { AppError } from '../errors';
const base = (a: Account) => spHost(a.region) + '/reports/2021-06-30';
export function spRequest(a: Account, r: Run, job: ReportJob, part: Part) {
  const first = Temporal.PlainDate.from(r.plan.window.start);
  const end = Temporal.PlainDate.from(r.plan.window.end); // exclusive
  // Amazon reads only the calendar date of these times for day and week reports, so send the
  // dates themselves as UTC. Orders and returns filter by exact time, so they get the account's
  // local midnight-to-midnight, which is how Seller Central counts a day.
  const local = (d: Temporal.PlainDate) => d.toZonedDateTime(a.source_timezone).toInstant();
  const range = job.exactTimes
    ? {
        dataStartTime: local(first).toString(),
        dataEndTime: local(end).subtract({ milliseconds: 1 }).toString(),
      }
    : {
        dataStartTime: `${first}T00:00:00Z`,
        dataEndTime: `${end.subtract({ days: 1 })}T23:59:59Z`,
      };
  return {
    reportType: job.reportType,
    marketplaceIds: [a.marketplace_id],
    ...(job.partitionKind === 'snapshot' ? {} : range),
    reportOptions: { ...job.options, ...part.options },
  };
}
export async function createSpReport(env: Env, a: Account, r: Run, job: ReportJob, part: Part) {
  const data = (await (
    await amazonRequest(env, a, r, 'sp', 'createReport', base(a) + '/reports', {
      method: 'POST',
      body: JSON.stringify(spRequest(a, r, job, part)),
    })
  ).json()) as { reportId?: string };
  if (!data.reportId)
    throw new AppError('missing_report_id', 'SP-API did not return a report ID.', 502);
  return data.reportId;
}
export async function getSpReport(env: Env, a: Account, r: Run, reportId: string) {
  return (
    await amazonRequest(
      env,
      a,
      r,
      'sp',
      'getReport',
      base(a) + '/reports/' + encodeURIComponent(reportId),
    )
  ).json() as Promise<{ processingStatus: string; reportDocumentId?: string }>;
}
export async function getSpDocument(env: Env, a: Account, r: Run, documentId: string) {
  return (
    await amazonRequest(
      env,
      a,
      r,
      'sp',
      'getReportDocument',
      base(a) + '/documents/' + encodeURIComponent(documentId),
    )
  ).json() as Promise<{ url: string; compressionAlgorithm?: string }>;
}
export async function listSpReports(
  env: Env,
  a: Account,
  r: Run,
  job: ReportJob,
  nextToken?: string,
) {
  const query = nextToken
    ? new URLSearchParams({ nextToken })
    : new URLSearchParams({
        reportTypes: job.reportType!,
        createdSince: r.plan.window.start + 'T00:00:00Z',
        createdUntil: r.plan.window.end + 'T00:00:00Z',
        processingStatuses: 'DONE',
        pageSize: '100',
      });
  return (
    await amazonRequest(env, a, r, 'sp', 'getReports', base(a) + '/reports?' + query)
  ).json() as Promise<{
    reports: { reportId: string; reportDocumentId?: string; createdTime: string }[];
    nextToken?: string;
  }>;
}
