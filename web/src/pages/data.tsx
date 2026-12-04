import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { DatabaseIcon, PauseIcon, PlayIcon, RefreshCwIcon } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { AccountPicker, EmptyState, ErrorState, PageHeader, PageSkeleton } from '@/components/page';
import { StatusBadge } from '@/components/status';
import { api, post, type Account, type Report } from '@/lib/api';
import { fmtDay, fmtWhen } from '@/lib/format';
import { go, href } from '@/lib/router';

const SOURCES = ['Advertising', 'Seller Central', 'Vendor Central'];

export function DataPage({ params }: { params: URLSearchParams }) {
  const accounts = useQuery({ queryKey: ['accounts'], queryFn: () => api<Account[]>('/accounts') });
  const accountId = params.get('account') || accounts.data?.[0]?.id || '';
  const source = params.get('source') || 'All';
  const data = useQuery({
    queryKey: ['data', accountId],
    queryFn: () =>
      api<{ reports: Report[]; pausedSince: string | null }>(
        '/data?accountId=' + encodeURIComponent(accountId),
      ),
    enabled: !!accountId,
    refetchInterval: 30_000,
  });
  const queryClient = useQueryClient();
  const refresh = () => void queryClient.invalidateQueries({ queryKey: ['data'] });
  // job undefined = every report of the account.
  const sync = useMutation({
    mutationFn: (job?: string) => post('/sync', { accountId, ...(job ? { job } : {}) }),
    onSuccess: (_, job) => {
      const r = data.data?.reports.find((x) => x.job === job);
      toast(r ? `${r.name} is syncing` : 'Syncing every report for this account');
      refresh();
    },
    onError: (e) => toast.error(e.message),
  });
  const pause = useMutation({
    mutationFn: (paused: boolean) => post('/pause', { paused }),
    onSuccess: (_, paused) => {
      toast(paused ? 'Automatic syncing is paused' : 'Automatic syncing is back on');
      refresh();
    },
    onError: (e) => toast.error(e.message),
  });
  const error = accounts.error || data.error;
  if (error) return <ErrorState error={error} retry={() => (accounts.refetch(), data.refetch())} />;
  if (accounts.data && !accounts.data.length)
    return (
      <>
        <PageHeader title="Data" />
        <EmptyState
          icon={DatabaseIcon}
          title="No data yet"
          action={
            <Button asChild>
              <a href="#/connect">Connect Amazon</a>
            </Button>
          }
        >
          Connect an Amazon account to start syncing.
        </EmptyState>
      </>
    );
  if (!accounts.data || !data.data) return <PageSkeleton />;
  const reports = data.data.reports;
  const { pausedSince } = data.data;
  const syncing = (job?: string) => sync.isPending && sync.variables === job;
  const groups = SOURCES.filter((g) => reports.some((r) => r.source === g));
  const shown = reports.filter((r) => source === 'All' || r.source === source);
  const live = reports.filter((r) => r.state !== 'off');
  const ok = live.filter((r) => r.state === 'ok').length;
  const history = Math.max(0, ...reports.map((r) => r.days));
  const link = (a: string, s: string) =>
    href('data', { account: a, source: s === 'All' ? undefined : s });
  return (
    <>
      <PageHeader
        title="Data"
        description="Every report we sync and when it updates next."
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <AccountPicker
              accounts={accounts.data}
              value={accountId}
              onChange={(id) => go(link(id, 'All'))}
            />
            <Button variant="outline" disabled={syncing()} onClick={() => sync.mutate(undefined)}>
              <RefreshCwIcon className={syncing() ? 'animate-spin' : undefined} />
              Sync all now
            </Button>
            <Button
              variant="outline"
              disabled={pause.isPending}
              onClick={() => pause.mutate(!pausedSince)}
            >
              {pausedSince ? <PlayIcon /> : <PauseIcon />}
              {pausedSince ? 'Resume syncing' : 'Pause all syncing'}
            </Button>
          </div>
        }
      />
      {pausedSince && (
        <Card className="flex-row items-center gap-3 p-3.5 sm:p-4">
          <PauseIcon className="text-muted-foreground size-5 shrink-0" />
          <div className="text-sm">
            Automatic syncing is paused for every account since {fmtWhen(pausedSince)}. Use{' '}
            <span className="font-medium">Sync now</span> to update a report yourself, or{' '}
            <span className="font-medium">Resume syncing</span> to let overdue reports catch up.
          </div>
        </Card>
      )}
      <div className="grid grid-cols-3 gap-2 sm:gap-4">
        <Card className="p-3.5 sm:p-5">
          <div className="text-muted-foreground text-xs sm:text-sm">Reports up to date</div>
          <div className="mt-1 text-xl font-semibold tabular-nums sm:text-2xl">
            {ok}{' '}
            <span className="text-muted-foreground text-sm font-normal sm:text-base">
              of {live.length}
            </span>
          </div>
          <div className="bg-muted mt-3 h-1.5 overflow-hidden rounded-full">
            <div
              className="bg-success h-full rounded-full transition-all"
              style={{ width: `${live.length ? (ok / live.length) * 100 : 0}%` }}
            />
          </div>
        </Card>
        <Card className="p-3.5 sm:p-5">
          <div className="text-muted-foreground text-xs sm:text-sm">Longest history</div>
          <div className="mt-1 text-xl font-semibold tabular-nums sm:text-2xl">
            {history}{' '}
            <span className="text-muted-foreground text-sm font-normal sm:text-base">days</span>
          </div>
        </Card>
        <Card className="p-3.5 sm:p-5">
          <div className="text-muted-foreground text-xs sm:text-sm">Rows stored</div>
          <div className="mt-1 text-xl font-semibold tabular-nums sm:text-2xl">
            {reports.reduce((s, r) => s + r.rows, 0).toLocaleString()}
          </div>
        </Card>
      </div>
      <Tabs value={source} onValueChange={(s) => go(link(accountId, s))}>
        <TabsList>
          {['All', ...groups].map((g) => (
            <TabsTrigger key={g} value={g}>
              {g}
              <span className="text-muted-foreground text-xs tabular-nums">
                {g === 'All' ? reports.length : reports.filter((r) => r.source === g).length}
              </span>
            </TabsTrigger>
          ))}
        </TabsList>
      </Tabs>
      <Card className="overflow-hidden p-0">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Report</TableHead>
              <TableHead>Status</TableHead>
              <TableHead className="hidden md:table-cell">History</TableHead>
              <TableHead className="hidden sm:table-cell">Up to</TableHead>
              <TableHead>Next update</TableHead>
              <TableHead className="w-0" />
            </TableRow>
          </TableHeader>
          <TableBody>
            {shown.map((r) => (
              <TableRow key={r.job}>
                <TableCell>
                  <div className="font-medium">{r.name}</div>
                  {source === 'All' && groups.length > 1 && (
                    <div className="text-muted-foreground text-xs">{r.source}</div>
                  )}
                </TableCell>
                <TableCell>
                  <StatusBadge state={r.state} label={r.label} />
                </TableCell>
                <TableCell className="text-muted-foreground hidden tabular-nums md:table-cell">
                  {r.days ? `${r.days} days` : '–'}
                </TableCell>
                <TableCell className="hidden whitespace-nowrap sm:table-cell">
                  {r.through ? fmtDay(r.through) : '–'}
                </TableCell>
                <TableCell className="text-muted-foreground whitespace-nowrap">
                  {r.state === 'off'
                    ? '–'
                    : r.state === 'running'
                      ? 'Continuing'
                      : pausedSince
                        ? 'Paused'
                        : r.state === 'queued'
                          ? 'Continuing'
                          : fmtWhen(r.nextRun)}
                </TableCell>
                <TableCell className="text-right">
                  {r.state !== 'off' && (
                    <Button
                      variant="outline"
                      size="sm"
                      disabled={r.state === 'running' || syncing(r.job)}
                      onClick={() => sync.mutate(r.job)}
                    >
                      <RefreshCwIcon className={syncing(r.job) ? 'animate-spin' : undefined} />
                      <span className="hidden sm:inline">Sync now</span>
                    </Button>
                  )}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </Card>
    </>
  );
}
