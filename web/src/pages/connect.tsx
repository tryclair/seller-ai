import * as React from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ArrowRightIcon,
  CheckCircle2Icon,
  ExternalLinkIcon,
  Loader2Icon,
  MegaphoneIcon,
  ShieldCheckIcon,
  StoreIcon,
  TruckIcon,
  XCircleIcon,
} from 'lucide-react';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { EmptyState, ErrorState, PageHeader, PageSkeleton } from '@/components/page';
import { api, post, SignedOut, type Account, type Me } from '@/lib/api';
import { COUNTRY_NAMES, flag } from '@/lib/format';
import { go, useRoute } from '@/lib/router';
import { cn } from '@/lib/utils';

const KINDS = [
  [
    'ads',
    'Advertising',
    'Sponsored Products, Brands and Display. Every ad profile in one approval.',
    MegaphoneIcon,
  ],
  [
    'seller',
    'Seller Central',
    'Orders, sales and traffic, settlements, listings and Brand Analytics.',
    StoreIcon,
  ],
  ['vendor', 'Vendor Central', 'Vendor sales and traffic.', TruckIcon],
] as const;
const CRUMBS: [string, string?][] = [['Accounts', '#/accounts'], ['Connect Amazon']];

interface Target {
  amazonId: string;
  name?: string;
  country: string;
  currency?: string;
  connected: boolean;
}
type Step =
  | { at: 'form' }
  | { at: 'wait'; url: string; sessionId: string; business: string; tab: boolean }
  | { at: 'pick'; sessionId: string; business: string; targets: Target[] }
  | { at: 'end'; ok: false; title: string };

function StartForm({
  me,
  accounts,
  onStarted,
}: {
  me: Me;
  accounts: Account[];
  onStarted: (s: Step) => void;
}) {
  const { params } = useRoute();
  const firstKind = KINDS.find(([k]) => me.modes[k])?.[0] ?? 'ads';
  const [kind, setKind] = React.useState(params.get('kind') || firstKind);
  const mode = me.modes[kind as keyof Me['modes']];
  const [pasting, setPasting] = React.useState(false);
  const [country, setCountry] = React.useState(params.get('country') || 'IN');
  const [business, setBusiness] = React.useState(accounts[0]?.businessKey || '');
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState('');
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    // Open the tab inside the click, so the browser does not block it as a pop-up.
    const tab = window.open('about:blank', '_blank');
    setBusy(true);
    setError('');
    try {
      const started = await post<{ url: string; sessionId: string }>('/connect', {
        provider: kind,
        country,
      });
      if (tab) tab.location.href = started.url;
      onStarted({ at: 'wait', ...started, business: business.trim(), tab: !!tab });
    } catch (err) {
      tab?.close();
      if (err instanceof SignedOut) return;
      setError((err as Error).message);
      setBusy(false);
    }
  };
  return (
    <>
      <PageHeader
        crumbs={CRUMBS}
        title="Which Amazon account?"
        description="Pick the kind of account, then approve access on Amazon."
      />
      <form onSubmit={submit} className="flex flex-col gap-6">
        <RadioGroup
          value={kind}
          onValueChange={setKind}
          className="grid gap-3 md:grid-cols-3"
          aria-label="Account type"
        >
          {KINDS.map(([k, title, text, Icon]) => (
            <Label
              key={k}
              htmlFor={'kind-' + k}
              className={cn(
                'bg-card hover:border-foreground/20 flex cursor-pointer flex-col items-start gap-3 rounded-xl border p-5 font-normal shadow-xs transition-colors',
                kind === k && 'border-primary ring-primary/20 bg-accent/40 ring-2',
                !me.modes[k] && 'cursor-not-allowed opacity-50',
              )}
            >
              <div className="flex w-full items-center justify-between">
                <span
                  className={cn(
                    'bg-muted grid size-9 place-items-center rounded-lg',
                    kind === k && 'bg-primary text-primary-foreground',
                  )}
                >
                  <Icon className="size-4" />
                </span>
                <RadioGroupItem value={k} id={'kind-' + k} disabled={!me.modes[k]} />
              </div>
              <span className="text-base font-semibold">{title}</span>
              <span className="text-muted-foreground text-sm leading-relaxed">{text}</span>
              <span className="text-muted-foreground text-xs">
                {me.modes[k] === 'own'
                  ? 'With your own Amazon app'
                  : me.modes[k] === 'license'
                    ? 'With your license'
                    : 'Needs a license or your app keys'}
              </span>
            </Label>
          ))}
        </RadioGroup>
        <Card>
          <CardContent className="grid gap-5 sm:grid-cols-2">
            <div className="flex flex-col gap-2">
              <Label htmlFor="country">Marketplace</Label>
              <Select value={country} onValueChange={setCountry}>
                <SelectTrigger id="country" className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {me.countries.map((c) => (
                    <SelectItem key={c} value={c}>
                      <span aria-hidden="true">{flag(c)}</span> {COUNTRY_NAMES[c] || c}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="flex flex-col gap-2">
              <Label htmlFor="business">Business name</Label>
              <Input
                id="business"
                required
                maxLength={128}
                value={business}
                onChange={(e) => setBusiness(e.target.value)}
                placeholder="Acme Inc"
              />
              <p className="text-muted-foreground text-xs">
                Links this business's ads, sales and vendor data together.
              </p>
            </div>
          </CardContent>
        </Card>
        {error && (
          <Alert variant="destructive">
            <XCircleIcon />
            <AlertDescription>{error}</AlertDescription>
          </Alert>
        )}
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
          <Button type="submit" size="lg" disabled={busy || !mode}>
            {busy ? <Loader2Icon className="animate-spin" /> : null}
            Continue to Amazon <ArrowRightIcon />
          </Button>
          <span className="text-muted-foreground flex items-center gap-1.5 text-sm">
            <ShieldCheckIcon className="size-4" /> You approve on Amazon's own site. We never see
            your Amazon password.
          </span>
        </div>
      </form>
      {mode === 'own' &&
        (pasting ? (
          <PasteToken
            kind={kind}
            country={country}
            business={business.trim()}
            onStarted={onStarted}
          />
        ) : (
          <button
            type="button"
            className="text-muted-foreground self-start text-sm underline"
            onClick={() => setPasting(true)}
          >
            Already have a refresh token for your app? Paste it instead.
          </button>
        ))}
    </>
  );
}

// For a refresh token the owner already has, for example from self-authorizing their private
// SP-API app in Seller Central. The engine checks it with Amazon, then shows the account picker.
function PasteToken({
  kind,
  country,
  business,
  onStarted,
}: {
  kind: string;
  country: string;
  business: string;
  onStarted: (s: Step) => void;
}) {
  const [token, setToken] = React.useState('');
  const [sellerId, setSellerId] = React.useState('');
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState('');
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!business) return setError('Add a business name above first.');
    setBusy(true);
    setError('');
    try {
      const { sessionId } = await post<{ sessionId: string }>('/connect/token', {
        provider: kind,
        country,
        refreshToken: token.trim(),
        ...(kind === 'ads' ? {} : { sellingPartnerId: sellerId.trim() }),
      });
      const state = await api<{ targets: Target[] }>('/connect/' + encodeURIComponent(sessionId));
      onStarted({ at: 'pick', sessionId, business, targets: state.targets });
    } catch (err) {
      if (err instanceof SignedOut) return;
      setError((err as Error).message);
      setBusy(false);
    }
  };
  return (
    <Card>
      <CardContent>
        <form className="flex flex-col gap-4" onSubmit={submit}>
          <div className="flex flex-col gap-2">
            <Label htmlFor="token">Refresh token</Label>
            <Input
              id="token"
              type="password"
              autoComplete="off"
              required
              placeholder="Atzr|…"
              value={token}
              onChange={(e) => setToken(e.target.value)}
            />
          </div>
          {kind !== 'ads' && (
            <div className="flex flex-col gap-2">
              <Label htmlFor="seller-id">Merchant Token (seller ID)</Label>
              <Input
                id="seller-id"
                required
                placeholder="A1B2C3D4E5F6G7"
                value={sellerId}
                onChange={(e) => setSellerId(e.target.value)}
              />
              <p className="text-muted-foreground text-xs">
                In Seller Central: Settings, Account Info, Merchant Token.
              </p>
            </div>
          )}
          {error && <p className="text-destructive text-sm">{error}</p>}
          <Button type="submit" disabled={busy || !token.trim()} className="self-start">
            {busy && <Loader2Icon className="animate-spin" />} Check with Amazon
          </Button>
        </form>
      </CardContent>
    </Card>
  );
}

function Waiting({
  step,
  onNext,
}: {
  step: Extract<Step, { at: 'wait' }>;
  onNext: (s: Step) => void;
}) {
  const deadline = React.useRef(Date.now() + 15 * 60 * 1000);
  const state = useQuery({
    queryKey: ['connect', step.sessionId],
    queryFn: () =>
      api<{ status: string; targets: Target[] }>('/connect/' + encodeURIComponent(step.sessionId)),
    refetchInterval: 2500,
  });
  React.useEffect(() => {
    const s = state.data;
    if (s?.status === 'denied') onNext({ at: 'end', ok: false, title: 'Access was not approved' });
    else if (s?.status === 'done')
      onNext({
        at: 'pick',
        sessionId: step.sessionId,
        business: step.business,
        targets: s.targets,
      });
    else if (Date.now() > deadline.current)
      onNext({ at: 'end', ok: false, title: 'The Amazon sign-in timed out' });
  }, [state.data, state.dataUpdatedAt]);
  if (state.error) return <ErrorState error={state.error} retry={state.refetch} />;
  return (
    <>
      <PageHeader crumbs={CRUMBS} title="Approve access on Amazon" />
      <Card className="items-center px-6 py-12 text-center">
        <div className="relative mb-5 grid size-14 place-items-center">
          <span className="bg-primary/20 absolute inset-0 animate-ping rounded-full" />
          <span className="bg-primary text-primary-foreground relative grid size-14 place-items-center rounded-full">
            <Loader2Icon className="size-6 animate-spin" />
          </span>
        </div>
        <h3 className="text-lg font-semibold">Waiting for Amazon</h3>
        <p className="text-muted-foreground mt-1 max-w-md text-sm">
          {step.tab ? 'Amazon opened in a new tab.' : 'Your browser blocked the new tab.'} This page
          continues on its own once you click Allow.
        </p>
        <Button asChild variant="outline" className="mt-5">
          <a href={step.url} target="_blank" rel="noopener">
            Open Amazon{step.tab ? ' again' : ''} <ExternalLinkIcon />
          </a>
        </Button>
      </Card>
    </>
  );
}

function Pick({ step }: { step: Extract<Step, { at: 'pick' }> }) {
  const qc = useQueryClient();
  const fresh = step.targets.filter((t) => !t.connected);
  const [chosen, setChosen] = React.useState(() => new Set(fresh.map((t) => t.amazonId)));
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState('');
  const finish = async () => {
    if (!chosen.size) return;
    setBusy(true);
    setError('');
    try {
      const result = await post<{ added: unknown[]; failed: { message: string }[] }>(
        '/connect/' + encodeURIComponent(step.sessionId) + '/finish',
        { businessKey: step.business, amazonIds: [...chosen] },
      );
      qc.invalidateQueries({ queryKey: ['accounts'] });
      if (!result.failed.length) return go('#/accounts');
      setError(`${result.added.length} added. ${result.failed.map((f) => f.message).join(' ')}`);
    } catch (err) {
      if (err instanceof SignedOut) return;
      setError((err as Error).message);
    }
    setBusy(false);
  };
  return (
    <>
      <PageHeader
        crumbs={CRUMBS}
        title="Choose what to sync"
        description={`This Amazon login can see ${step.targets.length} ${step.targets.length === 1 ? 'account' : 'accounts'}.`}
      />
      <Alert variant="success">
        <CheckCircle2Icon />
        <AlertTitle>Amazon approved access</AlertTitle>
      </Alert>
      {step.targets.length ? (
        <Card className="gap-0 overflow-hidden p-0">
          {step.targets.map((t) => (
            <label
              key={t.amazonId}
              className="hover:bg-muted/40 flex cursor-pointer items-center gap-4 border-b px-5 py-4 last:border-0"
            >
              <Checkbox
                checked={t.connected || chosen.has(t.amazonId)}
                disabled={t.connected}
                onCheckedChange={(v) => {
                  const next = new Set(chosen);
                  if (v) next.add(t.amazonId);
                  else next.delete(t.amazonId);
                  setChosen(next);
                }}
              />
              <span className="text-xl" aria-hidden="true">
                {flag(t.country)}
              </span>
              <div className="min-w-0 flex-1">
                <div className="truncate font-medium">{t.name || step.business}</div>
                <div className="text-muted-foreground text-sm">
                  {COUNTRY_NAMES[t.country] || t.country}
                  {t.currency ? ` · ${t.currency}` : ''}
                </div>
              </div>
              <Badge variant={t.connected ? 'outline' : 'default'}>
                {t.connected ? 'Already syncing' : 'New'}
              </Badge>
            </label>
          ))}
        </Card>
      ) : (
        <Alert variant="info">
          <AlertDescription>
            Amazon returned no accounts for this login. Check that the login has access, then try
            again.
          </AlertDescription>
        </Alert>
      )}
      {error && (
        <Alert variant="destructive">
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}
      <div className="flex items-center gap-3">
        {fresh.length > 0 && (
          <Button size="lg" disabled={busy || !chosen.size} onClick={finish}>
            {busy && <Loader2Icon className="animate-spin" />}
            {busy ? 'Checking with Amazon…' : `Start syncing ${chosen.size || ''}`.trim()}
          </Button>
        )}
        <Button asChild variant="ghost">
          <a href="#/accounts">Back to accounts</a>
        </Button>
      </div>
    </>
  );
}

export function ConnectPage() {
  const me = useQuery({ queryKey: ['me'], queryFn: () => api<Me>('/me') });
  const accounts = useQuery({ queryKey: ['accounts'], queryFn: () => api<Account[]>('/accounts') });
  const [step, setStep] = React.useState<Step>({ at: 'form' });
  const error = me.error || accounts.error;
  if (error) return <ErrorState error={error} retry={() => (me.refetch(), accounts.refetch())} />;
  if (!me.data || !accounts.data) return <PageSkeleton />;
  if (!me.data.connect)
    return (
      <>
        <PageHeader crumbs={CRUMBS} title="Connect Amazon" />
        <Alert variant="info">
          <AlertDescription>
            <span>
              Add a license key or your own Amazon app keys first. Open{' '}
              <a className="font-medium underline" href="#/settings">
                Settings
              </a>
              .
            </span>
          </AlertDescription>
        </Alert>
      </>
    );
  if (step.at === 'wait') return <Waiting step={step} onNext={setStep} />;
  if (step.at === 'pick') return <Pick step={step} />;
  if (step.at === 'end')
    return (
      <>
        <PageHeader crumbs={CRUMBS} title={step.title} />
        <EmptyState
          icon={XCircleIcon}
          title="Nothing was added"
          action={<Button onClick={() => setStep({ at: 'form' })}>Try again</Button>}
        />
      </>
    );
  return <StartForm me={me.data} accounts={accounts.data} onStarted={setStep} />;
}
