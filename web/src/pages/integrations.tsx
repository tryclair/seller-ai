import * as React from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import {
  CheckIcon,
  ExternalLinkIcon,
  KeyRoundIcon,
  Loader2Icon,
  LockIcon,
  SparklesIcon,
} from 'lucide-react';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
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
import { ErrorState, PageHeader, PageSkeleton } from '@/components/page';
import { StatusBadge } from '@/components/status';
import { api, type Integration } from '@/lib/api';

const initials = (name: string) =>
  name
    .split(/\s+/)
    .map((w) => w[0])
    .join('')
    .slice(0, 2)
    .toUpperCase();
const Bold = ({ text }: { text: string }) => (
  <>
    {text
      .split(/\*\*([^*]+)\*\*/g)
      .map((part, i) => (i % 2 ? <strong key={i}>{part}</strong> : part))}
  </>
);

function AppLogo({ i, size = 44 }: { i: Integration; size?: number }) {
  return i.logo ? (
    <img
      src={`/ui/logos/${i.logo}`}
      alt=""
      width={size}
      height={size}
      className="rounded-lg border bg-white object-contain p-1"
    />
  ) : (
    <span
      aria-hidden="true"
      className="grid place-items-center rounded-lg font-bold text-white"
      style={{ background: i.color, width: size, height: size }}
    >
      {initials(i.name)}
    </span>
  );
}

function ConnectForm({ i, onDone }: { i: Integration; onDone: () => void }) {
  const qc = useQueryClient();
  const formRef = React.useRef<HTMLFormElement>(null);
  const save = useMutation({
    mutationFn: (body: Record<string, FormDataEntryValue>) =>
      api('/integrations/' + i.id, { method: 'POST', body: JSON.stringify(body) }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['integrations'] });
      onDone();
    },
  });
  const submit = () => {
    const form = formRef.current!;
    if (form.reportValidity()) save.mutate(Object.fromEntries(new FormData(form)));
  };
  // When the key is the only thing to fill in, pasting it is enough.
  const pasteSubmits = i.fields.filter((f) => !f.default).length === 1;
  return (
    <form
      ref={formRef}
      className="flex flex-col gap-5"
      onSubmit={(e) => {
        e.preventDefault();
        submit();
      }}
    >
      <ol className="flex flex-col gap-4">
        <li className="flex gap-3">
          <span className="bg-primary/10 text-primary grid size-6 shrink-0 place-items-center rounded-full text-xs font-semibold">
            1
          </span>
          <Button asChild variant="outline" size="sm">
            <a href={i.open.url} target="_blank" rel="noopener noreferrer">
              {i.open.label} <ExternalLinkIcon />
            </a>
          </Button>
        </li>
        {i.steps.map((t, n) => (
          <li key={n} className="flex gap-3 text-sm">
            <span className="bg-primary/10 text-primary grid size-6 shrink-0 place-items-center rounded-full text-xs font-semibold">
              {n + 2}
            </span>
            <span className="pt-0.5">
              <Bold text={t} />
            </span>
          </li>
        ))}
        <li className="flex gap-3">
          <span className="bg-primary/10 text-primary grid size-6 shrink-0 place-items-center rounded-full text-xs font-semibold">
            {i.steps.length + 2}
          </span>
          <div className="flex flex-1 flex-col gap-3">
            {i.fields.map((f, n) => (
              <div key={f.name} className="flex flex-col gap-2">
                <Label htmlFor={'f-' + f.name}>{n ? f.label : 'Paste it here'}</Label>
                <Input
                  id={'f-' + f.name}
                  name={f.name}
                  type={f.secret ? 'password' : 'text'}
                  required={!f.default}
                  defaultValue={f.default}
                  autoComplete="off"
                  spellCheck={false}
                  placeholder={f.secret ? 'Your key' : ''}
                  autoFocus={n === 0}
                  onPaste={pasteSubmits && f.secret ? () => setTimeout(submit, 0) : undefined}
                />
              </div>
            ))}
          </div>
        </li>
      </ol>
      {save.error && (
        <Alert variant="destructive">
          <AlertDescription>{save.error.message}</AlertDescription>
        </Alert>
      )}
      <DialogFooter className="items-center border-t pt-4 sm:justify-between">
        <span className="text-muted-foreground flex items-center gap-1.5 text-xs">
          <LockIcon className="size-3.5" /> Stored encrypted in your own Cloudflare account.
        </span>
        <Button type="submit" disabled={save.isPending}>
          {save.isPending && <Loader2Icon className="animate-spin" />}
          {save.isPending ? 'Checking…' : 'Connect'}
        </Button>
      </DialogFooter>
    </form>
  );
}

function Manage({
  i,
  onReplace,
  onClose,
}: {
  i: Integration;
  onReplace: () => void;
  onClose: () => void;
}) {
  const qc = useQueryClient();
  const remove = useMutation({
    mutationFn: () => api('/integrations/' + i.id, { method: 'DELETE' }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['integrations'] });
      toast(`${i.name} disconnected`);
      onClose();
    },
  });
  return (
    <div className="flex flex-col gap-4">
      <div className="bg-muted/50 flex items-center gap-3 rounded-lg border p-3 text-sm">
        <KeyRoundIcon className="text-muted-foreground size-4" />
        <span className="flex-1">
          {i.fromInstall ? 'Added during setup' : `Key ending ${(i.hint || '').replace('…', '')}`}
        </span>
        <StatusBadge state="ok" label="Connected" />
      </div>
      <p className="text-muted-foreground text-sm">
        {i.syncs
          ? `${i.name} data downloads every night.`
          : `Claude looks things up in ${i.name} when you ask.`}
      </p>
      {remove.error && (
        <Alert variant="destructive">
          <AlertDescription>{remove.error.message}</AlertDescription>
        </Alert>
      )}
      <DialogFooter>
        {!i.fromInstall && (
          <Button variant="destructive" disabled={remove.isPending} onClick={() => remove.mutate()}>
            {remove.isPending && <Loader2Icon className="animate-spin" />}
            Disconnect
          </Button>
        )}
        <Button variant="outline" onClick={onReplace}>
          Use a different key
        </Button>
      </DialogFooter>
    </div>
  );
}

function IntegrationDialog({ i, onClose }: { i: Integration | null; onClose: () => void }) {
  const [mode, setMode] = React.useState<'manage' | 'connect' | 'done'>('connect');
  React.useEffect(() => {
    if (i) setMode(i.connected ? 'manage' : 'connect');
  }, [i]);
  return (
    <Dialog open={!!i} onOpenChange={(o) => !o && onClose()}>
      <DialogContent aria-describedby={undefined}>
        {i && mode === 'done' ? (
          <div className="flex flex-col items-center gap-2 py-6 text-center">
            <span className="bg-success text-background mb-2 grid size-12 place-items-center rounded-full">
              <CheckIcon className="size-6" strokeWidth={3} />
            </span>
            <DialogTitle>{i.name} is connected</DialogTitle>
            <DialogDescription>{i.done}</DialogDescription>
            <Button className="mt-4 min-w-28" onClick={onClose}>
              Done
            </Button>
          </div>
        ) : (
          i && (
            <>
              <DialogHeader className="flex-row items-center gap-3">
                <AppLogo i={i} size={40} />
                <DialogTitle>{mode === 'manage' ? i.name : `Connect ${i.name}`}</DialogTitle>
              </DialogHeader>
              {mode === 'manage' ? (
                <Manage i={i} onReplace={() => setMode('connect')} onClose={onClose} />
              ) : (
                <ConnectForm i={i} onDone={() => setMode('done')} />
              )}
            </>
          )
        )}
      </DialogContent>
    </Dialog>
  );
}

export function IntegrationsPage() {
  const list = useQuery({
    queryKey: ['integrations'],
    queryFn: () => api<Integration[]>('/integrations'),
  });
  const [openId, setOpenId] = React.useState<string | null>(null);
  if (list.error) return <ErrorState error={list.error} retry={list.refetch} />;
  if (!list.data) return <PageSkeleton />;
  const open = list.data.find((i) => i.id === openId) ?? null;
  return (
    <>
      <PageHeader
        title="Integrations"
        description="Connect the tools you use. Claude reads them together with your Amazon data."
      />
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {list.data.map((i) => (
          <Card key={i.id} className="hover:border-foreground/15 transition-colors">
            <CardContent className="flex flex-1 flex-col gap-3">
              <div className="flex items-start justify-between">
                <AppLogo i={i} />
                {i.connected && <StatusBadge state="ok" label="Connected" />}
              </div>
              <div>
                <h3 className="font-semibold">{i.name}</h3>
                <p className="text-muted-foreground mt-1 text-sm leading-relaxed">{i.blurb}</p>
              </div>
            </CardContent>
            <CardFooter>
              <Button
                size="sm"
                variant={i.connected ? 'outline' : 'default'}
                onClick={() => setOpenId(i.id)}
              >
                {i.connected ? 'Manage' : 'Connect'}
              </Button>
            </CardFooter>
          </Card>
        ))}
        <Card className="bg-transparent border-dashed shadow-none">
          <CardContent className="flex flex-1 flex-col gap-3">
            <span className="bg-primary/10 text-primary grid size-11 place-items-center rounded-lg">
              <SparklesIcon className="size-5" />
            </span>
            <div>
              <h3 className="font-semibold">Need another tool?</h3>
              <p className="text-muted-foreground mt-1 text-sm leading-relaxed">
                Ask Claude in your Sellerinfra folder:{' '}
                <strong className="text-foreground">“Add Helium 10 to my integrations.”</strong> It
                adds the tool here for you.
              </p>
            </div>
          </CardContent>
        </Card>
      </div>
      <IntegrationDialog i={open} onClose={() => setOpenId(null)} />
    </>
  );
}
