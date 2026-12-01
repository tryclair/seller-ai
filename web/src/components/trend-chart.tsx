import {
  Area,
  AreaChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  type TooltipContentProps,
} from 'recharts';
import type { Trend } from '@/lib/api';
import { fmtShortDay, money } from '@/lib/format';

function Tip({
  active,
  payload,
  label,
  currency,
  metric,
}: Partial<TooltipContentProps<number, string>> & {
  currency: string;
  metric: Trend['metric'];
}) {
  if (!active || !payload?.length) return null;
  const row = payload[0]!.payload as Trend['points'][number];
  return (
    <div className="bg-popover rounded-lg border px-3 py-2 text-xs shadow-md">
      <div className="mb-1 font-medium">{fmtShortDay(String(label))}</div>
      <div className="flex items-center gap-2">
        <span className="bg-chart-1 size-2 rounded-full" />
        {metric === 'ads' ? 'Ad sales' : 'Sales'}
        <span className="ml-auto pl-4 font-medium tabular-nums">
          {money(row.sales, currency, false)}
        </span>
      </div>
      {metric === 'ads' && (
        <div className="flex items-center gap-2">
          <span className="bg-chart-2 size-2 rounded-full" />
          Ad spend
          <span className="ml-auto pl-4 font-medium tabular-nums">
            {money(row.spend, currency, false)}
          </span>
        </div>
      )}
    </div>
  );
}

export function TrendChart({ trend, id }: { trend: Trend; id: string }) {
  return (
    <div className="h-28 w-full" role="img" aria-label="Daily trend for the last 30 days">
      <ResponsiveContainer width="100%" height="100%">
        <AreaChart data={trend.points} margin={{ top: 4, right: 0, bottom: 0, left: 0 }}>
          <defs>
            <linearGradient id={`sales-${id}`} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="var(--chart-1)" stopOpacity={0.28} />
              <stop offset="100%" stopColor="var(--chart-1)" stopOpacity={0} />
            </linearGradient>
          </defs>
          <XAxis dataKey="date" hide />
          <Tooltip
            cursor={{ stroke: 'var(--border)' }}
            content={(p) => (
              <Tip
                active={p.active}
                payload={p.payload as never}
                label={p.label}
                currency={trend.currency}
                metric={trend.metric}
              />
            )}
          />
          <Area
            type="monotone"
            dataKey="sales"
            stroke="var(--chart-1)"
            strokeWidth={2}
            fill={`url(#sales-${id})`}
            isAnimationActive={false}
          />
          {trend.metric === 'ads' && (
            <Area
              type="monotone"
              dataKey="spend"
              stroke="var(--chart-2)"
              strokeWidth={1.5}
              strokeDasharray="4 3"
              fill="transparent"
              isAnimationActive={false}
            />
          )}
        </AreaChart>
      </ResponsiveContainer>
    </div>
  );
}
