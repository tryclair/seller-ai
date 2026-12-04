import * as React from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import {
  DownloadIcon,
  ImagesIcon,
  Loader2Icon,
  RefreshCwIcon,
  SearchIcon,
  SparklesIcon,
  StarIcon,
} from 'lucide-react';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { EmptyState, ErrorState, PageHeader, PageSkeleton } from '@/components/page';
import {
  api,
  post,
  type StudioOption,
  type StudioProduct,
  type StudioProducts,
  type StudioRun,
  type StudioSetup,
  type StudioType,
} from '@/lib/api';
import { when } from '@/lib/format';
import { go, href } from '@/lib/router';
import { cn } from '@/lib/utils';

// Amazon serves smaller copies of a listing photo when the size code goes before the extension.
const thumb = (link: string | null | undefined, px: number) =>
  link ? link.replace(/(\.[a-z]+)$/i, `._AC_SL${px}_$1`) : undefined;
const SLOTS = 9;

function useSetup() {
  return useQuery({ queryKey: ['studio'], queryFn: () => api<StudioSetup>('/studio') });
}

function Slots({ n }: { n: number }) {
  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex gap-0.5" aria-hidden="true">
        {Array.from({ length: SLOTS }, (_, i) => (
          <span
            key={i}
            className={cn(
              'h-1.5 flex-1 rounded-full',
              i < n ? (n < 7 ? 'bg-warning' : 'bg-success') : 'bg-muted',
            )}
          />
        ))}
      </div>
      <span className="text-muted-foreground text-xs">
        {n} of {SLOTS} image slots{n < 7 ? ' · room for more' : ''}
      </span>
    </div>
  );
}

function ProductList({ params, setup }: { params: URLSearchParams; setup: StudioSetup }) {
  const accountId = params.get('account') || setup.accounts[0]!.id;
  const filter = (params.get('filter') as 'all' | 'few' | 'variations') || 'all';
  const page = Number(params.get('page') || 1);
  const [q, setQ] = React.useState(params.get('q') ?? '');
  const link = (p: Record<string, string | number | undefined>) =>
    href('studio', {
      account: accountId,
      filter,
      q: params.get('q') ?? undefined,
      ...Object.fromEntries(
        Object.entries(p).map(([k, v]) => [k, v === undefined ? undefined : String(v)]),
      ),
    });
  const list = useQuery({
    queryKey: ['studio-products', accountId, filter, params.get('q'), page],
    queryFn: () =>
      api<StudioProducts>(
        '/studio/products?' +
          new URLSearchParams({ accountId, filter, page: String(page), q: params.get('q') ?? '' }),
      ),
  });
  const pages = list.data ? Math.max(1, Math.ceil(list.data.total / list.data.pageSize)) : 1;
  return (
    <>
      <PageHeader
        title="Studio"
        description="Make new listing and A+ images from your product photos. Pick a product to start."
        actions={
          setup.accounts.length > 1 && (
            <Select value={accountId} onValueChange={(id) => go(href('studio', { account: id }))}>
              <SelectTrigger aria-label="Account" className="w-full sm:w-64">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {setup.accounts.map((a) => (
                  <SelectItem key={a.id} value={a.id}>
                    {a.name} · {a.country}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          )
        }
      />
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
        <form
          className="relative flex-1"
          onSubmit={(e) => {
            e.preventDefault();
            go(link({ q: q || undefined, page: undefined }));
          }}
        >
          <SearchIcon className="text-muted-foreground absolute top-1/2 left-3 size-4 -translate-y-1/2" />
          <Input
            id="studio-search"
            className="pl-9"
            placeholder="Search by title or ASIN"
            value={q}
            onChange={(e) => setQ(e.target.value)}
          />
        </form>
        <div className="flex flex-wrap gap-1.5" role="group" aria-label="Filter">
          {(
            [
              ['all', 'All products'],
              ['few', 'Fewer than 7 images'],
              ['variations', 'Has variations'],
            ] as const
          ).map(([k, label]) => (
            <Button
              key={k}
              size="sm"
              variant={filter === k ? 'default' : 'outline'}
              className="rounded-full"
              onClick={() => go(link({ filter: k, page: undefined }))}
            >
              {label}
            </Button>
          ))}
        </div>
      </div>
      {list.error ? (
        <ErrorState error={list.error} retry={list.refetch} />
      ) : !list.data ? (
        <PageSkeleton />
      ) : !list.data.catalogSynced ? (
        <EmptyState icon={ImagesIcon} title="Your catalog is on its way">
          Studio shows your products after the first catalog sync from Seller Central. It runs
          daily, or start it now from Data with Sync now on “Product catalog”.
        </EmptyState>
      ) : !list.data.products.length ? (
        <EmptyState icon={SearchIcon} title="No products match">
          Try a different search or filter.
        </EmptyState>
      ) : (
        <>
          <p className="text-muted-foreground text-sm">
            {list.data.total.toLocaleString()} products, one per parent ASIN, best sellers first
          </p>
          <div className="grid grid-cols-[repeat(auto-fill,minmax(190px,1fr))] gap-4">
            {list.data.products.map((p) => (
              <a
                key={p.parent}
                href={href('studio', {
                  account: accountId,
                  asin: p.parent,
                  variant: p.matched ?? undefined,
                })}
                className="bg-card hover:border-primary/40 flex flex-col overflow-hidden rounded-xl border transition-colors"
              >
                <div className="grid aspect-square place-items-center border-b bg-white p-3">
                  {p.mainImage ? (
                    <img
                      src={thumb(p.mainImage, 400)}
                      alt=""
                      loading="lazy"
                      className="max-h-full object-contain"
                    />
                  ) : (
                    <ImagesIcon className="text-muted-foreground size-8" />
                  )}
                </div>
                <div className="flex flex-1 flex-col gap-2 p-3">
                  <span className="line-clamp-2 text-sm leading-snug font-medium">
                    {p.title ?? p.asin}
                  </span>
                  <div className="text-muted-foreground flex flex-wrap items-center gap-1.5 text-xs">
                    <span className="font-mono">{p.parent}</span>
                    {p.variations > 1 && (
                      <Badge variant="secondary">{p.variations} variations</Badge>
                    )}
                  </div>
                  <div className="mt-auto">
                    <Slots n={p.imageCount} />
                  </div>
                </div>
              </a>
            ))}
          </div>
          {pages > 1 && (
            <div className="flex items-center justify-center gap-3 text-sm">
              <Button
                variant="outline"
                size="sm"
                disabled={page <= 1}
                onClick={() => go(link({ page: page - 1 }))}
              >
                Previous
              </Button>
              <span className="text-muted-foreground tabular-nums">
                Page {page} of {pages}
              </span>
              <Button
                variant="outline"
                size="sm"
                disabled={page >= pages}
                onClick={() => go(link({ page: page + 1 }))}
              >
                Next
              </Button>
            </div>
          )}
        </>
      )}
    </>
  );
}

function OptionCard({
  run,
  option,
  wide,
  onRetry,
  onSave,
  busy,
}: {
  run: StudioRun;
  option: StudioOption;
  wide: boolean;
  onRetry: () => void;
  onSave: () => void;
  busy: boolean;
}) {
  const box = cn(
    'relative grid place-items-center overflow-hidden rounded-lg border bg-white',
    wide ? 'aspect-[970/600]' : 'aspect-square',
  );
  return (
    <div className="flex flex-col gap-2">
      {option.status === 'done' && option.url ? (
        <a
          href={option.url}
          target="_blank"
          rel="noreferrer"
          className={cn(box, option.saved && 'ring-primary ring-2 ring-offset-2')}
        >
          <img
            src={option.url}
            alt={`Option ${option.n + 1}`}
            className="h-full w-full object-contain"
          />
          <span className="bg-foreground text-background absolute top-2 left-2 rounded px-1.5 text-[11px] font-semibold">
            Option {option.n + 1}
          </span>
        </a>
      ) : option.status === 'failed' ? (
        <div className={cn(box, 'bg-muted/40 p-4 text-center')}>
          <span className="text-muted-foreground text-xs">
            {option.message ?? 'This option failed.'}
          </span>
        </div>
      ) : (
        <div className={cn(box, 'bg-muted animate-pulse')}>
          <Loader2Icon className="text-muted-foreground size-5 animate-spin" />
        </div>
      )}
      <div className="flex flex-wrap gap-1.5">
        {option.status === 'done' ? (
          <>
            <Button
              size="sm"
              variant={option.saved ? 'default' : 'outline'}
              onClick={onSave}
              disabled={busy}
            >
              <StarIcon className={cn(option.saved && 'fill-current')} />
              {option.saved ? 'Saved' : 'Save'}
            </Button>
            <Button size="sm" variant="outline" asChild>
              <a href={`${option.url}?download=1`} download>
                <DownloadIcon /> Download
              </a>
            </Button>
          </>
        ) : option.status === 'failed' || (option.status === 'pending' && !busy) ? (
          <Button size="sm" variant="outline" onClick={onRetry}>
            <RefreshCwIcon /> {option.status === 'failed' ? 'Try again' : 'Make this one'}
          </Button>
        ) : null}
      </div>
      <span className="sr-only">{run.typeName}</span>
    </div>
  );
}

function ProductView({ params, setup }: { params: URLSearchParams; setup: StudioSetup }) {
  const qc = useQueryClient();
  const accountId = params.get('account') || setup.accounts[0]!.id;
  const asin = params.get('asin')!;
  const key = ['studio-product', accountId, asin];
  const product = useQuery({
    queryKey: key,
    queryFn: () =>
      api<StudioProduct>(`/studio/products/${asin}?accountId=${encodeURIComponent(accountId)}`),
    // Keep checking while an option is still being made in another tab or after a reload.
    refetchInterval: (q) =>
      q.state.data?.runs.some((r) => r.options.some((o) => o.status === 'running')) ? 4000 : false,
  });
  const [variant, setVariant] = React.useState(-1);
  const [shown, setShown] = React.useState(0);
  const [type, setType] = React.useState('lifestyle');
  const [source, setSource] = React.useState(0);
  const [notes, setNotes] = React.useState('');
  const [provider, setProvider] = React.useState(setup.providers[0]?.id ?? '');
  const [making, setMaking] = React.useState<Set<string>>(new Set());
  const results = React.useRef<HTMLDivElement>(null);
  const putRun = (run: StudioRun) =>
    qc.setQueryData<StudioProduct>(key, (old) =>
      old
        ? {
            ...old,
            runs: [run, ...old.runs.filter((r) => r.id !== run.id)].sort((a, b) =>
              b.createdAt.localeCompare(a.createdAt),
            ),
          }
        : old,
    );
  const make = async (runId: string, n: number) => {
    const tag = `${runId}:${n}`;
    setMaking((s) => new Set(s).add(tag));
    try {
      putRun(await post<StudioRun>(`/studio/runs/${runId}/options/${n}`));
    } catch (error) {
      toast.error((error as Error).message);
    } finally {
      setMaking((s) => {
        const next = new Set(s);
        next.delete(tag);
        return next;
      });
    }
  };
  const generate = useMutation({
    mutationFn: (body: unknown) => post<StudioRun>('/studio/runs', body),
    onSuccess: (run) => {
      putRun(run);
      results.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      // Each option is its own request, so they arrive one by one.
      run.options.forEach((o) => void make(run.id, o.n));
    },
  });
  const save = useMutation({
    mutationFn: ({ run, n, saved }: { run: string; n: number; saved: boolean }) =>
      post<StudioRun>(`/studio/runs/${run}/options/${n}/save`, { saved }),
    onSuccess: putRun,
  });
  if (product.error) return <ErrorState error={product.error} retry={product.refetch} />;
  if (!product.data) return <PageSkeleton />;
  const p = product.data;
  // Opened from a search for one variation: start on that one.
  const wanted = p.variations.findIndex((x) => x.asin === params.get('variant'));
  const v =
    p.variations[variant >= 0 ? Math.min(variant, p.variations.length - 1) : Math.max(wanted, 0)]!;
  const t: StudioType = setup.types.find((x) => x.id === type) ?? setup.types[0]!;
  const groups = [...new Set(setup.types.map((x) => x.group))];
  const shownImg = v.images[Math.min(shown, v.images.length - 1)];
  const src = v.images[Math.min(source, v.images.length - 1)];
  return (
    <>
      <PageHeader
        crumbs={[['Studio', href('studio', { account: accountId })], [p.parent]]}
        title={<span className="line-clamp-2 text-xl">{v.title ?? v.asin}</span>}
      />
      <div className="grid items-start gap-6 xl:grid-cols-[minmax(0,1.05fr)_minmax(0,1fr)]">
        <Card className="gap-4 p-4">
          <div className="grid gap-3 sm:grid-cols-[64px_minmax(0,1fr)]">
            <div className="order-2 flex gap-2 overflow-x-auto sm:order-1 sm:flex-col">
              {v.images.map((img, i) => (
                <button
                  key={img.variant}
                  onClick={() => setShown(i)}
                  aria-label={`Show ${img.variant}`}
                  className={cn(
                    'relative size-16 shrink-0 rounded-lg border bg-white p-1',
                    i === shown && 'border-primary ring-primary ring-1',
                  )}
                >
                  <img src={thumb(img.link, 120)} alt="" className="h-full w-full object-contain" />
                  <span className="bg-foreground text-background absolute bottom-0.5 left-0.5 rounded px-1 text-[9px] font-semibold">
                    {img.variant}
                  </span>
                </button>
              ))}
              {Array.from({ length: Math.max(0, Math.min(2, SLOTS - v.images.length)) }, (_, i) => (
                <div
                  key={'empty' + i}
                  className="text-muted-foreground bg-muted/50 grid size-16 shrink-0 place-items-center rounded-lg border border-dashed text-center text-[10px] leading-tight"
                >
                  Empty
                  <br />
                  slot
                </div>
              ))}
            </div>
            <div className="order-1 grid aspect-square place-items-center rounded-lg border bg-white p-6 sm:order-2">
              {shownImg ? (
                <img
                  src={thumb(shownImg.link, 1000)}
                  alt="Current listing image"
                  className="max-h-full object-contain"
                />
              ) : (
                <ImagesIcon className="text-muted-foreground size-10" />
              )}
            </div>
          </div>
          <div className="text-muted-foreground flex flex-wrap items-center gap-x-2 gap-y-1 text-xs">
            <span className="font-mono">{v.asin}</span>
            {v.brand && <span>· {v.brand}</span>}
            <span>
              · {v.images.length} of {SLOTS} image slots used
            </span>
          </div>
          {p.variations.length > 1 && (
            <div className="flex flex-col gap-2">
              <span className="text-muted-foreground text-xs">
                {p.variations.length} variations, best sellers first. Images are made for the one
                you pick.
              </span>
              <div className="flex max-h-28 flex-wrap gap-1.5 overflow-y-auto">
                {p.variations.map((x, i) => (
                  <Button
                    key={x.asin}
                    size="sm"
                    variant={x.asin === v.asin ? 'default' : 'outline'}
                    onClick={() => {
                      setVariant(i);
                      setShown(0);
                      setSource(0);
                    }}
                  >
                    {x.label}
                  </Button>
                ))}
              </div>
            </div>
          )}
        </Card>

        <Card className="gap-4 p-4 xl:sticky xl:top-4">
          <h2 className="font-semibold">Create images</h2>
          {groups.map((g) => (
            <div key={g} className="flex flex-col gap-2">
              <span className="text-muted-foreground text-[11px] font-semibold tracking-wider uppercase">
                {g}
              </span>
              <div className="grid grid-cols-[repeat(auto-fill,minmax(150px,1fr))] gap-2">
                {setup.types
                  .filter((x) => x.group === g)
                  .map((x) => (
                    <button
                      key={x.id}
                      onClick={() => setType(x.id)}
                      aria-pressed={x.id === type}
                      className={cn(
                        'flex flex-col gap-0.5 rounded-lg border p-2.5 text-left transition-colors',
                        x.id === type
                          ? 'border-primary bg-accent ring-primary ring-1'
                          : 'hover:border-primary/40',
                      )}
                    >
                      <span className="text-sm font-semibold">{x.name}</span>
                      <span className="text-muted-foreground text-xs leading-snug">{x.why}</span>
                    </button>
                  ))}
              </div>
            </div>
          ))}
          <div className="flex flex-col gap-4 border-t pt-4">
            <div className="flex flex-col gap-2">
              <Label>Start from this photo</Label>
              <div className="flex flex-wrap gap-1.5">
                {v.images.map((img, i) => (
                  <button
                    key={img.variant}
                    onClick={() => setSource(i)}
                    aria-label={`Start from ${img.variant}`}
                    className={cn(
                      'size-11 rounded-md border bg-white p-0.5',
                      i === source && 'border-primary ring-primary ring-1',
                    )}
                  >
                    <img
                      src={thumb(img.link, 120)}
                      alt=""
                      className="h-full w-full object-contain"
                    />
                  </button>
                ))}
              </div>
              <span className="text-muted-foreground text-xs">
                The product is kept exactly as it looks in this photo.
              </span>
            </div>
            {t.rules && (
              <div className="flex flex-col gap-2">
                <Label>Amazon main image rules, applied for you</Label>
                <div className="flex flex-wrap gap-1.5">
                  {t.rules.map((r) => (
                    <Badge key={r} variant="secondary">
                      {r}
                    </Badge>
                  ))}
                </div>
              </div>
            )}
            {t.callouts && (
              <div className="flex flex-col gap-2">
                <Label>Callouts from your title</Label>
                {v.callouts.length ? (
                  <div className="flex flex-wrap gap-1.5">
                    {v.callouts.map((c) => (
                      <Badge key={c} variant="secondary">
                        {c}
                      </Badge>
                    ))}
                  </div>
                ) : (
                  <span className="text-muted-foreground text-xs">
                    Your title has no separate feature phrases, so the image shows features without
                    words.
                  </span>
                )}
                <span className="text-muted-foreground text-xs">
                  Only claims already in your listing are used.
                </span>
              </div>
            )}
            <div className="flex flex-col gap-2">
              <Label htmlFor="studio-notes">
                Anything to add?{' '}
                <span className="text-muted-foreground font-normal">(optional)</span>
              </Label>
              <textarea
                id="studio-notes"
                maxLength={500}
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder={
                  type === 'lifestyle'
                    ? 'e.g. on a wooden desk in a bright home office'
                    : 'e.g. warmer light'
                }
                className="border-input bg-background min-h-16 rounded-md border px-3 py-2 text-sm"
              />
            </div>
            {!setup.providers.length ? (
              <Alert>
                <AlertDescription>
                  Connect Google Gemini or OpenAI on the{' '}
                  <a className="text-primary underline" href={href('integrations')}>
                    Integrations
                  </a>{' '}
                  page to make images.
                </AlertDescription>
              </Alert>
            ) : (
              <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                <div className="flex items-center gap-2">
                  {setup.providers.length > 1 ? (
                    <Select value={provider} onValueChange={setProvider}>
                      <SelectTrigger aria-label="Image service" className="w-40">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {setup.providers.map((x) => (
                          <SelectItem key={x.id} value={x.id}>
                            {x.name}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  ) : (
                    <span className="text-muted-foreground text-xs">
                      With {setup.providers[0]!.name}
                    </span>
                  )}
                  <span className="text-muted-foreground text-xs">
                    {t.wide ? 'Wide A+ shape' : 'Square'} · about a minute
                  </span>
                </div>
                <Button
                  disabled={!src || generate.isPending}
                  onClick={() =>
                    generate.mutate({
                      accountId,
                      asin: v.asin,
                      type,
                      source: src!.link,
                      notes,
                      provider,
                    })
                  }
                >
                  {generate.isPending ? <Loader2Icon className="animate-spin" /> : <SparklesIcon />}
                  Generate 4 options
                </Button>
              </div>
            )}
            {generate.error && (
              <Alert variant="destructive">
                <AlertDescription>{generate.error.message}</AlertDescription>
              </Alert>
            )}
          </div>
        </Card>
      </div>

      <div ref={results} className="flex flex-col gap-6">
        {!p.runs.length ? (
          <Card>
            <CardContent className="text-muted-foreground text-sm">
              Pick an image type and press Generate. You get 4 options to choose from, and they stay
              here.
            </CardContent>
          </Card>
        ) : (
          p.runs.map((run) => {
            const rt = setup.types.find((x) => x.id === run.type);
            const variation = p.variations.find((x) => x.asin === run.asin);
            return (
              <Card key={run.id} className="gap-4 p-4">
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <h3 className="font-semibold">{run.typeName}</h3>
                  <span className="text-muted-foreground text-xs">
                    {variation && p.variations.length > 1 ? `${variation.label} · ` : ''}
                    {run.provider === 'openai' ? 'OpenAI' : 'Gemini'} · {when(run.createdAt)}
                    {run.notes ? ` · “${run.notes}”` : ''}
                  </span>
                </div>
                <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
                  {run.options.map((o) => (
                    <OptionCard
                      key={o.n}
                      run={run}
                      option={o}
                      wide={!!rt?.wide}
                      busy={making.has(`${run.id}:${o.n}`) || o.status === 'running'}
                      onRetry={() => void make(run.id, o.n)}
                      onSave={() => save.mutate({ run: run.id, n: o.n, saved: !o.saved })}
                    />
                  ))}
                </div>
              </Card>
            );
          })
        )}
        {p.runs.length > 0 && (
          <p className="text-muted-foreground text-xs">
            Saved images stay here for this product. Download one to upload it in Seller Central.
          </p>
        )}
      </div>
    </>
  );
}

export function StudioPage({ params }: { params: URLSearchParams }) {
  const setup = useSetup();
  if (setup.error) return <ErrorState error={setup.error} retry={setup.refetch} />;
  if (!setup.data) return <PageSkeleton />;
  if (!setup.data.accounts.length)
    return (
      <>
        <PageHeader title="Studio" />
        <EmptyState icon={ImagesIcon} title="Connect Seller Central first">
          Studio uses your Seller Central catalog for product photos. Connect a seller account on
          the Accounts page.
        </EmptyState>
      </>
    );
  return params.get('asin') ? (
    <ProductView params={params} setup={setup.data} />
  ) : (
    <ProductList params={params} setup={setup.data} />
  );
}
