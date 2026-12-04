import * as React from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import {
  ArrowRightIcon,
  CheckCircle2Icon,
  GitPullRequestArrowIcon,
  InboxIcon,
  Loader2Icon,
  ShieldCheckIcon,
  Undo2Icon,
  XCircleIcon,
} from 'lucide-react';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Card, CardContent, CardFooter } from '@/components/ui/card';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { EmptyState, ErrorState, PageHeader, PageSkeleton } from '@/components/page';
import { ChangeBadge, StatusBadge } from '@/components/status';
import { api, post, type ChangeDetail, type ChangeSet, type ChangeSettings } from '@/lib/api';
import { count, when } from '@/lib/format';
import { go, href } from '@/lib/router';

function LimitsDialog({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
}) {
  const qc = useQueryClient();
  const settings = useQuery({
    queryKey: ['change-settings'],
    queryFn: () => api<ChangeSettings>('/change-settings'),
    enabled: open,
  });
  const [form, setForm] = React.useState<ChangeSettings | null>(null);
  React.useEffect(() => {
    if (open && settings.data) setForm(settings.data);
  }, [open, settings.data]);
  const save = useMutation({
    mutationFn: (body: ChangeSettings) => post('/change-settings', body),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['change-settings'] });
      toast.success('Safety limits saved');
      onOpenChange(false);
    },
  });
  const fields: [keyof ChangeSettings, string, string][] = [
    ['maxBidChangePct', 'Largest bid change (%)', 'Up or down, per keyword, target or ad group.'],
    [
      'maxBudgetIncreasePct',
      'Largest budget increase (%)',
      'Per campaign. Lowering a budget has no limit.',
    ],
    ['maxPriceChangePct', 'Largest price change (%)', 'Up or down, per listing.'],
    ['maxItems', 'Most changes in one set', 'Listings are capped at 50 per set.'],
  ];
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Safety limits</DialogTitle>
          <DialogDescription>
            Claude can only propose changes inside these limits. Bigger moves have to be split, or
            approved after you raise a limit.
          </DialogDescription>
        </DialogHeader>
        {!form ? (
          <div className="grid h-40 place-items-center">
            <Loader2Icon className="text-muted-foreground size-5 animate-spin" />
          </div>
        ) : (
          <form
            id="limits"
            className="flex flex-col gap-5"
            onSubmit={(e) => {
              e.preventDefault();
              save.mutate(form);
            }}
          >
            <div className="grid gap-4 sm:grid-cols-2">
              {fields.map(([key, label, hint]) => (
                <div key={key} className="flex flex-col gap-2">
                  <Label htmlFor={key}>{label}</Label>
                  <Input
                    id={key}
                    type="number"
                    min={1}
                    required
                    value={String(form[key])}
                    onChange={(e) => setForm({ ...form, [key]: Number(e.target.value) })}
                  />
                  <p className="text-muted-foreground text-xs">{hint}</p>
                </div>
              ))}
            </div>
            <label className="bg-muted/50 flex cursor-pointer items-start gap-3 rounded-lg border p-4">
              <Switch
                checked={form.chatApproval}
                onCheckedChange={(v) => setForm({ ...form, chatApproval: v })}
                className="mt-0.5"
              />
              <span className="text-sm">
                <span className="font-medium">Let Claude apply after I say yes in chat</span>
                <span className="text-muted-foreground mt-0.5 block">
                  Off: you approve every change here. On: Claude can apply a set you agreed to in
                  the conversation.
                </span>
              </span>
            </label>
            {save.error && (
              <Alert variant="destructive">
                <AlertDescription>{save.error.message}</AlertDescription>
              </Alert>
            )}
          </form>
        )}
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button type="submit" form="limits" disabled={!form || save.isPending}>
            {save.isPending && <Loader2Icon className="animate-spin" />}
            Save limits
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function ChangeList() {
  const [limits, setLimits] = React.useState(false);
  const sets = useQuery({ queryKey: ['changes'], queryFn: () => api<ChangeSet[]>('/changes') });
  if (sets.error) return <ErrorState error={sets.error} retry={sets.refetch} />;
  if (!sets.data) return <PageSkeleton />;
  const waiting = sets.data.filter((s) => s.status === 'proposed'),
    history = sets.data.filter((s) => s.status !== 'proposed');
  return (
    <>
      <PageHeader
        title="Changes"
        description="What Claude proposed to change on Amazon. Nothing changes until you approve it here."
        actions={
          <Button variant="outline" onClick={() => setLimits(true)}>
            <ShieldCheckIcon /> Safety limits
          </Button>
        }
      />
      <section className="flex flex-col gap-3">
        <h2 className="flex items-center gap-2 text-sm font-semibold">
          Waiting for you
          {waiting.length > 0 && (
            <span className="bg-primary text-primary-foreground rounded-full px-2 text-xs">
              {waiting.length}
            </span>
          )}
        </h2>
        {waiting.length ? (
          <div className="grid gap-4 md:grid-cols-2">
            {waiting.map((s) => (
              <Card key={s.id} className="hover:border-primary/40 transition-colors">
                <CardContent className="flex flex-1 flex-col gap-3">
                  <div className="flex items-start gap-3">
                    <div className="min-w-0 flex-1">
                      <a
                        href={href('changes', { id: s.id })}
                        className="font-semibold hover:underline"
                      >
                        {s.title}
                      </a>
                      <p className="text-muted-foreground mt-0.5 text-xs">
                        {s.accountName} · {count(s.counts.total, 'change')} · proposed{' '}
                        {when(s.createdAt)}
                      </p>
                    </div>
                    <ChangeBadge status={s.status} />
                  </div>
                  <ul className="flex flex-col gap-1.5 text-sm">
                    {s.preview.map((l) => (
                      <li key={l} className="flex gap-2">
                        <ArrowRightIcon className="text-muted-foreground mt-0.5 size-3.5 shrink-0" />
                        {l}
                      </li>
                    ))}
                    {s.counts.total > s.preview.length && (
                      <li className="text-muted-foreground pl-5.5">
                        and {s.counts.total - s.preview.length} more
                      </li>
                    )}
                  </ul>
                </CardContent>
                <CardFooter>
                  <Button asChild size="sm">
                    <a href={href('changes', { id: s.id })}>Review changes</a>
                  </Button>
                </CardFooter>
              </Card>
            ))}
          </div>
        ) : (
          <EmptyState icon={InboxIcon} title="Nothing waiting">
            Ask Claude to fix bids, budgets, negatives or listings, and its proposal appears here
            for you to approve.
          </EmptyState>
        )}
      </section>
      {history.length > 0 && (
        <section className="flex flex-col gap-3">
          <h2 className="text-sm font-semibold">History</h2>
          <Card className="overflow-hidden p-0">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Change</TableHead>
                  <TableHead className="hidden md:table-cell">Account</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead className="hidden sm:table-cell">When</TableHead>
                  <TableHead className="text-right">Result</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {history.map((s) => (
                  <TableRow
                    key={s.id}
                    className="cursor-pointer"
                    onClick={() => go(href('changes', { id: s.id }))}
                  >
                    <TableCell>
                      <a
                        href={href('changes', { id: s.id })}
                        className="font-medium hover:underline"
                      >
                        {s.title}
                      </a>
                    </TableCell>
                    <TableCell className="text-muted-foreground hidden md:table-cell">
                      {s.accountName}
                    </TableCell>
                    <TableCell>
                      <ChangeBadge status={s.status} />
                    </TableCell>
                    <TableCell className="text-muted-foreground hidden whitespace-nowrap sm:table-cell">
                      {when(s.appliedAt || s.decidedAt || s.createdAt)}
                    </TableCell>
                    <TableCell className="text-muted-foreground text-right whitespace-nowrap tabular-nums">
                      {s.status === 'discarded'
                        ? '–'
                        : `${s.counts.done} of ${s.counts.total - (s.counts.discarded ?? 0)}`}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </Card>
        </section>
      )}
      <LimitsDialog open={limits} onOpenChange={setLimits} />
    </>
  );
}

function ChangeView({ id }: { id: string }) {
  const qc = useQueryClient();
  const s = useQuery({
    queryKey: ['change', id],
    queryFn: () => api<ChangeDetail>('/changes/' + encodeURIComponent(id)),
    refetchInterval: (q) => (q.state.data?.status === 'applying' ? 2000 : false),
  });
  // Positions of the changes to apply. Unticked ones are discarded when the rest are approved.
  const [kept, setKept] = React.useState<Set<number> | null>(null);
  const act = useMutation({
    mutationFn: (path: string) =>
      post<{ id?: string }>(
        '/changes/' + encodeURIComponent(id) + path,
        path === '/approve' && kept && kept.size < (s.data?.items.length ?? 0)
          ? { items: [...kept].sort((x, y) => x - y) }
          : undefined,
      ),
    onSuccess: (out, path) => {
      qc.invalidateQueries({ queryKey: ['changes'] });
      qc.invalidateQueries({ queryKey: ['change', id] });
      if (path === '/undo' && out.id) {
        toast('Undo prepared', { description: 'Review it, then approve to apply.' });
        go(href('changes', { id: out.id }));
      } else if (path === '/approve') toast.success('Changes sent to Amazon');
      else toast('Proposal discarded');
    },
  });
  if (s.error) return <ErrorState error={s.error} retry={s.refetch} />;
  if (!s.data) return <PageSkeleton />;
  const c = s.data;
  const results = c.items.some((i) => i.result);
  const proposed = c.status === 'proposed';
  const chosen = kept ?? new Set(c.items.map((_, n) => n));
  const toggle = (n: number, on: boolean) => {
    const next = new Set(chosen);
    if (on) next.add(n);
    else next.delete(n);
    setKept(next);
  };
  const allOn = chosen.size === c.items.length;
  const canUndo =
    (c.status === 'applied' || c.status === 'partly_applied') &&
    c.items.some((i) => i.undoable && i.result?.ok);
  const finished = c.status === 'applied' || c.status === 'partly_applied' || c.status === 'failed';
  const busy = act.isPending ? act.variables : null;
  return (
    <>
      <PageHeader
        crumbs={[['Changes', '#/changes'], [c.accountName || 'Change']]}
        title={c.title}
        actions={<ChangeBadge status={c.status} />}
      />
      <Card>
        <CardContent className="flex flex-col gap-2">
          <div className="text-muted-foreground text-xs font-medium tracking-wide uppercase">
            Why
          </div>
          <p className="leading-relaxed">{c.reason}</p>
          <p className="text-muted-foreground text-xs">
            Proposed {when(c.createdAt)}
            {c.appliedAt && <> · applied {when(c.appliedAt)}</>}
            {c.undoOf && (
              <>
                {' '}
                · this undoes{' '}
                <a
                  className="text-primary hover:underline"
                  href={href('changes', { id: c.undoOf })}
                >
                  an earlier change
                </a>
              </>
            )}
          </p>
        </CardContent>
      </Card>
      {finished && (
        <Alert variant={c.counts.failed || c.counts.skipped ? 'warning' : 'success'}>
          {c.counts.failed || c.counts.skipped ? <XCircleIcon /> : <CheckCircle2Icon />}
          <AlertDescription>
            {c.counts.done} of {c.counts.total} changes done
            {c.counts.failed ? `, ${c.counts.failed} failed` : ''}
            {c.counts.skipped ? `, ${c.counts.skipped} skipped` : ''}
            {c.counts.discarded ? `, ${c.counts.discarded} discarded by you` : ''}.
          </AlertDescription>
        </Alert>
      )}
      <Card className="overflow-hidden p-0">
        <Table>
          <TableHeader>
            <TableRow>
              {proposed && (
                <TableHead className="w-10">
                  <Checkbox
                    aria-label="Select all changes"
                    checked={allOn ? true : chosen.size ? 'indeterminate' : false}
                    onCheckedChange={(v) => setKept(v === true ? null : new Set())}
                  />
                </TableHead>
              )}
              <TableHead className="w-12">#</TableHead>
              <TableHead>Change</TableHead>
              {results && <TableHead>Result</TableHead>}
            </TableRow>
          </TableHeader>
          <TableBody>
            {c.items.map((it, n) => (
              <TableRow key={n} className={proposed && !chosen.has(n) ? 'opacity-50' : undefined}>
                {proposed && (
                  <TableCell>
                    <Checkbox
                      aria-label={`Keep change ${n + 1}`}
                      checked={chosen.has(n)}
                      onCheckedChange={(v) => toggle(n, v === true)}
                    />
                  </TableCell>
                )}
                <TableCell className="text-muted-foreground tabular-nums">{n + 1}</TableCell>
                <TableCell className={proposed && !chosen.has(n) ? 'line-through' : undefined}>
                  {it.label}
                  {!it.undoable && (
                    <span className="text-muted-foreground ml-2 text-xs">
                      can’t be undone automatically
                    </span>
                  )}
                </TableCell>
                {results && (
                  <TableCell>
                    {it.result &&
                      (it.result.ok ? (
                        <StatusBadge state="ok" label="Done" />
                      ) : it.result.discarded ? (
                        <StatusBadge state="off" label="Discarded" />
                      ) : (
                        <div className="flex flex-col items-start gap-1">
                          <StatusBadge
                            state={it.result.skipped ? 'off' : 'attention'}
                            label={it.result.skipped ? 'Skipped' : 'Failed'}
                          />
                          {it.result.message && (
                            <span className="text-muted-foreground text-xs">
                              {it.result.message}
                            </span>
                          )}
                        </div>
                      ))}
                  </TableCell>
                )}
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </Card>
      {act.error && (
        <Alert variant="destructive">
          <AlertDescription>{act.error.message}</AlertDescription>
        </Alert>
      )}
      {c.status === 'proposed' && (
        <Card className="bg-accent/50 flex-col gap-3 p-4 sm:flex-row sm:items-center">
          <p className="text-muted-foreground flex-1 text-sm">
            {allOn
              ? 'Approved changes go to Amazon right away. Untick any you don’t want.'
              : `${count(c.items.length - chosen.size, 'unticked change')} will be discarded. The rest go to Amazon right away.`}
          </p>
          <div className="flex gap-2">
            <Button variant="outline" disabled={!!busy} onClick={() => act.mutate('/discard')}>
              {busy === '/discard' && <Loader2Icon className="animate-spin" />}
              Discard all
            </Button>
            <Button disabled={!!busy || !chosen.size} onClick={() => act.mutate('/approve')}>
              {busy === '/approve' ? (
                <Loader2Icon className="animate-spin" />
              ) : (
                <GitPullRequestArrowIcon />
              )}
              Approve {count(chosen.size, 'change')}
            </Button>
          </div>
        </Card>
      )}
      {canUndo && (
        <div className="flex flex-wrap items-center gap-3">
          <Button variant="outline" disabled={!!busy} onClick={() => act.mutate('/undo')}>
            {busy === '/undo' ? <Loader2Icon className="animate-spin" /> : <Undo2Icon />}
            Undo these changes
          </Button>
          <span className="text-muted-foreground text-sm">Shows you an undo to approve first.</span>
        </div>
      )}
    </>
  );
}

export function ChangesPage({ params }: { params: URLSearchParams }) {
  const id = params.get('id');
  return id ? <ChangeView id={id} /> : <ChangeList />;
}
