import { useQuery } from '@tanstack/react-query';
import { PackageIcon } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { DataTable, usePagedTable, type Column, type TableState } from '@/components/data-table';
import { AccountPicker, EmptyState, ErrorState, PageHeader, PageSkeleton } from '@/components/page';
import { api, type Account, type ProductList, type ProductRow } from '@/lib/api';
import { fmtDay, money } from '@/lib/format';
import { acos, ctr, cvr, num, pct } from '@/lib/metrics';
import { go, href } from '@/lib/router';

const AMAZON: Record<string, string> = {
  IN: 'amazon.in',
  US: 'amazon.com',
  UK: 'amazon.co.uk',
  DE: 'amazon.de',
  FR: 'amazon.fr',
  IT: 'amazon.it',
  ES: 'amazon.es',
  CA: 'amazon.ca',
  AE: 'amazon.ae',
  JP: 'amazon.co.jp',
  AU: 'amazon.com.au',
};

function BuyBox({ r, domain }: { r: ProductRow; domain?: string }) {
  if (r.buyBox === 'you') return <Badge variant="outline">You</Badge>;
  if (r.buyBox === 'amazon') return <Badge variant="outline">Amazon</Badge>;
  if (r.buyBox === 'none') return <span className="text-muted-foreground">No Buy Box</span>;
  if (r.buyBox === 'other')
    return domain && r.buyBoxSeller ? (
      <a
        href={`https://www.${domain}/sp?seller=${encodeURIComponent(r.buyBoxSeller)}`}
        target="_blank"
        rel="noreferrer"
        className="text-destructive font-medium hover:underline"
      >
        Other seller
      </a>
    ) : (
      <span className="text-destructive font-medium">Other seller</span>
    );
  return <span className="text-muted-foreground">–</span>;
}

function columns(currency: string, domain?: string): Column<ProductRow>[] {
  return [
    {
      key: 'title',
      label: 'Product',
      className: 'max-w-[26rem] min-w-[16rem] whitespace-normal',
      render: (r) => (
        <div>
          <div className="line-clamp-2 font-medium break-words">
            {domain ? (
              <a
                href={`https://www.${domain}/dp/${r.asin}`}
                target="_blank"
                rel="noreferrer"
                className="hover:text-primary"
              >
                {r.title || 'Title not fetched yet'}
              </a>
            ) : (
              r.title || 'Title not fetched yet'
            )}
          </div>
          <div className="text-muted-foreground text-xs tabular-nums">{r.asin}</div>
        </div>
      ),
    },
    { key: 'buyBox', label: 'Buy Box', render: (r) => <BuyBox r={r} domain={domain} /> },
    {
      key: 'bsr',
      label: 'BSR',
      numeric: true,
      render: (r) => (r.bsr === null ? '–' : '#' + num(r.bsr)),
    },
    {
      key: 'spend',
      label: 'Ad spend',
      numeric: true,
      render: (r) => money(r.spend, currency, false),
    },
    { key: 'sales', label: 'Sales', numeric: true, render: (r) => money(r.sales, currency, false) },
    { key: 'ctr', label: 'CTR', numeric: true, render: (r) => pct(ctr(r), 2) },
    { key: 'cvr', label: 'CVR', numeric: true, render: (r) => pct(cvr(r)) },
    { key: 'acos', label: 'ACoS', numeric: true, render: (r) => pct(acos(r)) },
  ];
}

export function ProductsPage({ params }: { params: URLSearchParams }) {
  const accounts = useQuery({ queryKey: ['accounts'], queryFn: () => api<Account[]>('/accounts') });
  const ads = accounts.data?.filter((a) => a.kind === 'ads');
  const accountId = params.get('account') || ads?.[0]?.id || '';
  // The table state lives in the address so the back button returns to the same sort and page.
  const state: TableState = {
    sort: params.get('sort') || 'spend',
    dir: params.get('dir') === 'asc' ? 'asc' : 'desc',
    page: Math.max(1, Number(params.get('page')) || 1),
    q: params.get('q') || '',
  };
  const link = (s: TableState, account = accountId) =>
    href('products', {
      account,
      sort: s.sort === 'spend' ? undefined : s.sort,
      dir: s.dir === 'desc' ? undefined : s.dir,
      page: s.page > 1 ? String(s.page) : undefined,
      q: s.q || undefined,
    });
  const products = usePagedTable<ProductList>(
    ['products', accountId],
    '/products',
    { accountId },
    state,
    !!accountId,
  );
  const error = accounts.error || products.error;
  if (error)
    return <ErrorState error={error} retry={() => (accounts.refetch(), products.refetch())} />;
  if (ads && !ads.length)
    return (
      <>
        <PageHeader title="Products" />
        <EmptyState
          icon={PackageIcon}
          title="No Advertising account yet"
          action={
            <Button asChild>
              <a href="#/connect">Connect Amazon</a>
            </Button>
          }
        >
          Products appear once an Amazon Advertising account is connected and synced.
        </EmptyState>
      </>
    );
  if (!ads) return <PageSkeleton />;
  const data = products.data;
  const chosen = ads.find((a) => a.id === accountId);
  const w = data?.window;
  return (
    <>
      <PageHeader
        title="Products"
        description={w ? `Last 30 days · ${fmtDay(w.from)} – ${fmtDay(w.to)}` : 'Last 30 days'}
        actions={
          ads.length > 1 && (
            <AccountPicker
              accounts={ads}
              value={accountId}
              onChange={(id) => go(link({ ...state, page: 1, q: '' }, id))}
            />
          )
        }
      />
      <DataTable
        columns={columns(
          w?.currency ?? chosen?.currency ?? 'USD',
          chosen && AMAZON[chosen.country],
        )}
        data={data}
        loading={products.isFetching}
        state={state}
        onState={(s) => location.replace(link(s))}
        rowKey={(r) => r.asin}
        searchPlaceholder="Filter by ASIN or title"
        emptyText={
          w
            ? 'No product had ads in the last 30 days.'
            : 'Products appear after the first ad report download.'
        }
      />
    </>
  );
}
