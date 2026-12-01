import type { Account, Env, Part, Plan, ReportJob, Run } from '../types';
import { adsHost } from './marketplaces';
import { amazonRequest } from './request';
import { AppError } from '../errors';
export function adsRequest(job: ReportJob, plan: Plan) {
  const end = new Date(+new Date(plan.window.end + 'T00:00:00Z') - 86400000)
    .toISOString()
    .slice(0, 10);
  return {
    name: `sellerinfra ${job.name}`,
    startDate: plan.window.start,
    endDate: end,
    configuration: {
      adProduct: job.adProduct,
      groupBy: job.groupBy,
      columns: job.requestColumns,
      reportTypeId: job.reportType,
      timeUnit: 'DAILY',
      format: 'GZIP_JSON',
    },
  };
}
export async function createAdsReport(env: Env, a: Account, r: Run, job: ReportJob) {
  const response = await amazonRequest(
    env,
    a,
    r,
    'ads',
    'createReport',
    adsHost(a.region) + '/reporting/reports',
    { method: 'POST', body: JSON.stringify(adsRequest(job, r.plan)) },
  );
  const data = (await response.json()) as { reportId?: string; detail?: string; message?: string };
  const reportId =
    data.reportId ??
    /duplicate of\s*:\s*([a-f0-9-]+)/i.exec(data.detail ?? data.message ?? '')?.[1];
  if (!reportId) throw new AppError('missing_report_id', 'Amazon did not return a report ID.', 502);
  return reportId;
}
export async function getAdsReport(env: Env, a: Account, r: Run, reportId: string) {
  return (
    await amazonRequest(
      env,
      a,
      r,
      'ads',
      'getReport',
      adsHost(a.region) + '/reporting/reports/' + encodeURIComponent(reportId),
    )
  ).json() as Promise<{ status: string; url?: string; failureReason?: string }>;
}
export async function portfolioPage(env: Env, a: Account, r: Run, nextToken?: string) {
  return amazonRequest(env, a, r, 'ads', 'portfolios', adsHost(a.region) + '/portfolios/list', {
    method: 'POST',
    body: JSON.stringify({ maxResults: 500, ...(nextToken ? { nextToken } : {}) }),
    headers: {
      accept: 'application/vnd.portfoliov3+json',
      'content-type': 'application/vnd.portfoliov3+json',
    },
  });
}
