import { c, defineJob } from '../types';
import { fields } from './fields';
import type { ReportJob, Row, Account, Plan, Part } from '../../types';
export type SellerDefinition = Partial<Omit<ReportJob, 'map'>> &
  Pick<ReportJob, 'columns' | 'key' | 'reportType' | 'lookbackDays'> & {
    mapper?: (raw: Row, a: Account, p: Plan, part: Part, n: number) => Row | null;
  };
export function sellerJob(name: string, s: SellerDefinition) {
  return defineJob({
    name,
    version: 1,
    accountKind: 'seller',
    provider: 'sp',
    acquisition: 'report',
    schedule: 'daily',
    partitionKind: 'day',
    windowDays: 30,
    lagDays: 1,
    refreshDays: 30,
    write: 'window',
    dateColumn: 'report_date',
    format: ['sp_orders', 'sp_returns', 'sp_listings', 'sp_settlements'].includes(name)
      ? 'tsv'
      : 'json',
    dependencies: [],
    description: `${name.replaceAll('_', ' ')}. Scope and keys are fixed by the job contract.`,
    ...s,
  });
}
export function vendorJob(name: string) {
  const sales = name === 'vc_sales';
  return defineJob({
    name,
    version: 1,
    accountKind: 'vendor',
    provider: 'sp',
    acquisition: 'report',
    schedule: 'daily',
    partitionKind: 'day',
    lookbackDays: 1460,
    windowDays: 14,
    lagDays: 4,
    refreshDays: 14,
    write: 'window',
    format: 'json',
    jsonPaths: [sales ? '$.salesByAsin.*' : '$.trafficByAsin.*'],
    reportType: sales ? 'GET_VENDOR_SALES_REPORT' : 'GET_VENDOR_TRAFFIC_REPORT',
    options: { reportPeriod: 'DAY', sellingProgram: 'RETAIL' },
    dependencies: [],
    dateColumn: 'report_date',
    description: `Vendor daily ${sales ? 'sales by distributor view' : 'traffic'}. Do not sum distributor views.`,
    columns: {
      ...fields('asin'),
      report_date: c('date', 'startDate'),
      start_date: c('date', 'startDate'),
      end_date: c('date', 'endDate'),
      ...(sales
        ? {
            distributor_view: c('text', 'distributor_view'),
            ...fields('ordered_units shipped_units customer_returns', 'bigint'),
            ordered_revenue_amount: c('numeric', 'orderedRevenue.amount'),
            shipped_revenue_amount: c('numeric', 'shippedRevenue.amount'),
            shipped_cogs_amount: c('numeric', 'shippedCogs.amount'),
          }
        : { glance_views: c('bigint', 'glanceViews') }),
    },
    key: ['report_date', 'asin', ...(sales ? ['distributor_view'] : [])],
  });
}
