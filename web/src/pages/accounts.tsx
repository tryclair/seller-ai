import { useQuery } from '@tanstack/react-query';
import {
  AlertTriangleIcon,
  ArrowRightIcon,
  BookOpenTextIcon,
  CheckIcon,
  CloudIcon,
  DatabaseIcon,
  MessageSquareTextIcon,
  MoonStarIcon,
  PlusIcon,
  StoreIcon,
} from 'lucide-react';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardFooter } from '@/components/ui/card';
import { ErrorState, PageHeader, PageSkeleton } from '@/components/page';
import { StatusBadge } from '@/components/status';
import { TrendChart } from '@/components/trend-chart';
import { api, type Account, type Me, type Trend } from '@/lib/api';
import { COUNTRY_NAMES, flag, money } from '@/lib/format';
import { href } from '@/lib/router';
import { cn } from '@/lib/utils';

function Welcome({ me }: { me: Me }) {
  const done = [
    [me.host === 'node' ? 'Running on your server' : 'Cloudflare account connected', CloudIcon],
    ['Engine running, nightly sync scheduled', MoonStarIcon],
    ['Claude can read your data', MessageSquareTextIcon],
  ] as const;
  return (
    <>
      <PageHeader
        title="Your Amazon data engine is ready"
        description={`It runs on ${me.host === 'node' ? 'your own server' : 'your own Cloudflare account'}. One step left: connect Amazon.`}
      />
      <Card className="overflow-hidden">
        <CardContent className="flex flex-col gap-1 p-2">
          {done.map(([label, Icon]) => (
            <div key={label} className="flex items-center gap-3 rounded-lg px-3 py-3">
              <span className="bg-success text-background grid size-6 place-items-center rounded-full">
                <CheckIcon className="size-3.5" strokeWidth={3} />
              </span>
              <span className="flex-1 text-sm">{label}</span>
              <Icon className="text-muted-foreground size-4" />
            </div>
          ))}
          <div className="bg-accent/60 flex flex-col gap-3 rounded-lg px-3 py-4 sm:flex-row sm:items-center">
            <span className="border-primary size-6 shrink-0 rounded-full border-2 border-dashed" />
            <div className="flex-1">
              <div className="text-sm font-semibold">Connect your Amazon accounts</div>
              <div className="text-muted-foreground text-sm">
                Advertising, Seller Central or Vendor Central. One approval on Amazon per login.
              </div>
            </div>
            {me.connect ? (
              <Button asChild>
                <a href="#/connect">
                  Connect Amazon <ArrowRightIcon />
                </a>
              </Button>
            ) : (
              <Button asChild variant="outline">
                <a href="#/settings">
                  Set up Amazon access <ArrowRightIcon />
                </a>
              </Button>
            )}
          </div>
        </CardContent>
      </Card>
      <div className="grid gap-4 sm:grid-cols-3">
        {[
          ['First download', 'Everything Amazon still has, over a few hours.'],
          ['Nightly update', 'Every night at 2 am the recent days refresh.'],
          ['Ask Claude', 'Questions work as soon as the first reports land.'],
        ].map(([title, text], i) => (
          <Card key={title} className="p-5">
            <div className="text-muted-foreground mb-3 text-xs font-medium">Step {i + 1}</div>
            <div className="font-semibold">{title}</div>
            <p className="text-muted-foreground mt-1 text-sm">{text}</p>
          </Card>
        ))}
      </div>
    </>
  );
}

function Stat({
  label,
  value,
  hint,
  tone,
}: {
  label: string;
  value: React.ReactNode;
  hint?: string;
  tone?: string;
}) {
  return (
    <Card className="p-3.5 sm:p-5">
      <div className="text-muted-foreground text-xs sm:text-sm">{label}</div>
      <div
        className={cn('mt-1 text-xl font-semibold tracking-tight tabular-nums sm:text-2xl', tone)}
      >
        {value}
      </div>
      {hint && <div className="text-muted-foreground mt-0.5 hidden text-xs sm:block">{hint}</div>}
    </Card>
  );
}

function Totals({ trend }: { trend: Trend }) {
  const sales = trend.points.reduce((s, p) => s + p.sales, 0);
  const spend = trend.points.reduce((s, p) => s + p.spend, 0);
  const items: [string, string, string][] =
    trend.metric === 'ads'
      ? [
          ['Ad sales', money(sales, trend.currency), 'bg-chart-1'],
          ['Ad spend', money(spend, trend.currency), 'bg-chart-2'],
          ['ACOS', sales ? `${((spend / sales) * 100).toFixed(1)}%` : '–', ''],
        ]
      : [['Sales', money(sales, trend.currency), 'bg-chart-1']];
  return (
    <div className="flex flex-wrap gap-x-6 gap-y-2">
      {items.map(([label, value, dot]) => (
        <div key={label}>
          <div className="text-muted-foreground flex items-center gap-1.5 text-xs">
            {dot && <span className={cn('size-2 rounded-full', dot)} />}
            {label}
          </div>
          <div className="text-lg font-semibold tabular-nums">{value}</div>
        </div>
      ))}
    </div>
  );
}

function AccountCard({ a, trend }: { a: Account; trend?: Trend }) {
  return (
    <Card className="hover:border-foreground/15 transition-colors">
      <CardContent className="flex flex-col gap-4">
        <div className="flex items-start gap-3">
          <span
            className="bg-muted grid size-10 shrink-0 place-items-center rounded-lg text-xl"
            aria-hidden="true"
          >
            {flag(a.country)}
          </span>
          <div className="min-w-0 flex-1">
            <div className="truncate font-semibold">{a.name}</div>
            <div className="text-muted-foreground text-sm">
              {a.type} · {COUNTRY_NAMES[a.country] ?? a.country} · {a.currency}
            </div>
          </div>
          <StatusBadge
            state={a.status}
            label={
              a.status === 'attention' ? 'Needs you' : a.status === 'ok' ? 'Up to date' : 'Syncing'
            }
          />
        </div>
        {a.status === 'syncing' && <p className="text-muted-foreground text-sm">{a.label}</p>}
        {trend && trend.points.length > 1 ? (
          <div className="flex flex-col gap-3">
            <div className="flex items-end justify-between gap-3">
              <Totals trend={trend} />
              <Badge variant="outline">Last {trend.points.length} days</Badge>
            </div>
            <TrendChart trend={trend} id={a.id} />
          </div>
        ) : (
          <div className="bg-muted/50 text-muted-foreground grid h-28 place-items-center rounded-lg text-sm">
            {a.kind === 'vendor'
              ? 'Ask Claude about vendor sales.'
              : 'The chart appears once the first reports land.'}
          </div>
        )}
      </CardContent>
      <CardFooter className="justify-between">
        <Button asChild variant="ghost" size="sm" className="-ml-2">
          <a href={href('memory', { account: a.id })}>
            <BookOpenTextIcon /> Memory
          </a>
        </Button>
        <Button asChild variant="outline" size="sm">
          <a href={href('data', { account: a.id })}>
            <DatabaseIcon /> See data
          </a>
        </Button>
      </CardFooter>
    </Card>
  );
}

export function AccountsPage() {
  const accounts = useQuery({
    queryKey: ['accounts'],
    queryFn: () => api<Account[]>('/accounts'),
    refetchInterval: 60_000,
  });
  const me = useQuery({ queryKey: ['me'], queryFn: () => api<Me>('/me') });
  const trends = useQuery({
    queryKey: ['trends'],
    queryFn: () => api<Record<string, Trend>>('/trends'),
    enabled: !!accounts.data?.length,
  });
  if (accounts.error || me.error)
    return (
      <ErrorState
        error={(accounts.error || me.error)!}
        retry={() => (accounts.refetch(), me.refetch())}
      />
    );
  if (!accounts.data || !me.data) return <PageSkeleton />;
  const list = accounts.data;
  if (!list.length) return <Welcome me={me.data} />;
  const attention = list.filter((a) => a.status === 'attention');
  const syncing = list.filter((a) => a.status === 'syncing').length;
  const businesses = new Set(list.map((a) => a.businessKey)).size;
  return (
    <>
      <PageHeader
        title="Accounts"
        description="Accounts with the same business name are read together, so ads, sales and vendor numbers line up."
        actions={
          me.data.connect && (
            <Button asChild>
              <a href="#/connect">
                <PlusIcon /> Connect account
              </a>
            </Button>
          )
        }
      />
      {attention.map((a) => (
        <Alert key={a.id} variant="warning">
          <AlertTriangleIcon />
          <AlertTitle>
            {a.name} · {a.type}
          </AlertTitle>
          <AlertDescription>
            <span>{a.label}.</span>
            {me.data.connect && /approve/.test(a.label) && (
              <Button asChild size="sm" className="mt-2">
                <a href={href('connect', { kind: a.kind, country: a.country })}>Reconnect</a>
              </Button>
            )}
          </AlertDescription>
        </Alert>
      ))}
      <div className="grid grid-cols-3 gap-2 sm:gap-4">
        <Stat
          label="Connected accounts"
          value={list.length}
          hint={`${businesses} ${businesses === 1 ? 'business' : 'businesses'}`}
        />
        <Stat
          label="Up to date"
          value={`${list.filter((a) => a.status === 'ok').length} of ${list.length}`}
          hint={syncing ? `${syncing} still on the first download` : 'Refreshes every night'}
        />
        <Stat
          label="Need your attention"
          value={attention.length}
          tone={attention.length ? 'text-destructive' : 'text-success'}
          hint={attention.length ? 'See the notes above' : 'All good'}
        />
      </div>
      <div className="grid gap-4 md:grid-cols-2">
        {list.map((a) => (
          <AccountCard key={a.id} a={a} trend={trends.data?.[a.id]} />
        ))}
      </div>
      {trends.data && Object.keys(trends.data).length > 0 && (
        <p className="text-muted-foreground flex items-center gap-2 text-xs">
          <StoreIcon className="size-3.5" />
          Amazon keeps adding late sales to the last 14 days, so recent days can still rise.
        </p>
      )}
    </>
  );
}
