import * as React from 'react';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import {
  ArrowDownIcon,
  ArrowUpIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  ChevronsUpDownIcon,
  SearchIcon,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { api, type AdTotals, type Paged } from '@/lib/api';
import { money } from '@/lib/format';
import { acos, ctr, cvr, num, pct } from '@/lib/metrics';
import { cn } from '@/lib/utils';

export interface TableState {
  sort: string;
  dir: 'asc' | 'desc';
  page: number;
  q: string;
}
export interface Column<R> {
  key: string;
  label: string;
  numeric?: boolean;
  // Columns marked optional hide on phones.
  optional?: boolean;
  className?: string;
  render: (row: R) => React.ReactNode;
}
// The metric columns every analytics table shares, in the same order.
export function metricColumns<R extends AdTotals>(currency: string): Column<R>[] {
  return [
    {
      key: 'impressions',
      label: 'Impressions',
      numeric: true,
      optional: true,
      render: (r) => num(r.impressions),
    },
    { key: 'clicks', label: 'Clicks', numeric: true, optional: true, render: (r) => num(r.clicks) },
    { key: 'ctr', label: 'CTR', numeric: true, render: (r) => pct(ctr(r), 2) },
    { key: 'spend', label: 'Spend', numeric: true, render: (r) => money(r.spend, currency, false) },
    { key: 'sales', label: 'Sales', numeric: true, render: (r) => money(r.sales, currency, false) },
    { key: 'orders', label: 'Orders', numeric: true, optional: true, render: (r) => num(r.orders) },
    { key: 'cvr', label: 'CVR', numeric: true, render: (r) => pct(cvr(r)) },
    { key: 'acos', label: 'ACoS', numeric: true, render: (r) => pct(acos(r)) },
  ];
}

// Sorting, paging and search all run on the server; this hook holds the state and the request.
export function usePagedTable<T extends Paged<unknown>>(
  key: unknown[],
  path: string,
  params: Record<string, string>,
  state: TableState,
  enabled = true,
) {
  const query = new URLSearchParams({
    ...params,
    sort: state.sort,
    dir: state.dir,
    page: String(state.page),
    ...(state.q ? { q: state.q } : {}),
  });
  return useQuery({
    queryKey: [...key, state],
    queryFn: () => api<T>(`${path}?${query}`),
    placeholderData: keepPreviousData,
    enabled,
  });
}
export const nextSort = (state: TableState, key: string, numeric: boolean): TableState => ({
  ...state,
  sort: key,
  dir: state.sort === key ? (state.dir === 'desc' ? 'asc' : 'desc') : numeric ? 'desc' : 'asc',
  page: 1,
});

function SearchBox({
  value,
  onChange,
  placeholder,
}: {
  value: string;
  onChange: (q: string) => void;
  placeholder: string;
}) {
  const [text, setText] = React.useState(value);
  React.useEffect(() => setText(value), [value]);
  React.useEffect(() => {
    if (text === value) return;
    const t = setTimeout(() => onChange(text), 300);
    return () => clearTimeout(t);
  }, [text, value, onChange]);
  return (
    <div className="relative w-full sm:w-72">
      <SearchIcon className="text-muted-foreground pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2" />
      <Input
        type="search"
        value={text}
        onChange={(e) => setText(e.target.value)}
        placeholder={placeholder}
        aria-label={placeholder}
        className="pl-9"
      />
    </div>
  );
}

export function DataTable<R>({
  title,
  description,
  columns,
  data,
  loading,
  state,
  onState,
  rowKey,
  rowHref,
  searchPlaceholder,
  emptyText,
}: {
  title?: React.ReactNode;
  description?: React.ReactNode;
  columns: Column<R>[];
  data?: Paged<R>;
  loading: boolean;
  state: TableState;
  onState: (s: TableState) => void;
  rowKey: (row: R, i: number) => string;
  rowHref?: (row: R) => string;
  searchPlaceholder: string;
  emptyText: string;
}) {
  const total = data?.total ?? 0;
  const pages = Math.max(1, Math.ceil(total / (data?.pageSize ?? 50)));
  const first = total ? (state.page - 1) * (data?.pageSize ?? 50) + 1 : 0;
  const last = Math.min(total, state.page * (data?.pageSize ?? 50));
  const onSearch = React.useCallback(
    (q: string) => onState({ ...state, q, page: 1 }),
    [state, onState],
  );
  return (
    <section className="flex flex-col gap-3">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        {title && (
          <div>
            <h2 className="text-lg font-semibold tracking-tight">{title}</h2>
            {description && <p className="text-muted-foreground text-sm">{description}</p>}
          </div>
        )}
        <SearchBox value={state.q} onChange={onSearch} placeholder={searchPlaceholder} />
      </div>
      <Card className="overflow-hidden p-0">
        <Table aria-busy={loading}>
          <TableHeader>
            <TableRow className="hover:bg-transparent">
              {columns.map((c) => {
                const active = state.sort === c.key;
                const Icon = !active
                  ? ChevronsUpDownIcon
                  : state.dir === 'desc'
                    ? ArrowDownIcon
                    : ArrowUpIcon;
                return (
                  <TableHead
                    key={c.key}
                    aria-sort={
                      active ? (state.dir === 'desc' ? 'descending' : 'ascending') : undefined
                    }
                    className={cn(
                      c.numeric && 'text-right',
                      c.optional && 'hidden md:table-cell',
                      c.className,
                    )}
                  >
                    <button
                      type="button"
                      onClick={() => onState(nextSort(state, c.key, !!c.numeric))}
                      className={cn(
                        'hover:text-foreground inline-flex cursor-pointer items-center gap-1 rounded-sm outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50',
                        c.numeric && 'flex-row-reverse',
                        active && 'text-foreground',
                      )}
                    >
                      {c.label}
                      <Icon className={cn('size-3.5', !active && 'opacity-40')} />
                    </button>
                  </TableHead>
                );
              })}
            </TableRow>
          </TableHeader>
          <TableBody className={cn(loading && data && 'opacity-60 transition-opacity')}>
            {!data
              ? Array.from({ length: 6 }, (_, i) => (
                  <TableRow key={i}>
                    <TableCell colSpan={columns.length}>
                      <Skeleton className="h-5 w-full" />
                    </TableCell>
                  </TableRow>
                ))
              : data.rows.map((row, i) => (
                  <TableRow
                    key={rowKey(row, i)}
                    className={cn(rowHref && 'cursor-pointer')}
                    onClick={rowHref ? () => (location.hash = rowHref(row)) : undefined}
                  >
                    {columns.map((c) => (
                      <TableCell
                        key={c.key}
                        className={cn(
                          c.numeric && 'text-right whitespace-nowrap tabular-nums',
                          c.optional && 'hidden md:table-cell',
                          c.className,
                        )}
                      >
                        {c.render(row)}
                      </TableCell>
                    ))}
                  </TableRow>
                ))}
            {data && !data.rows.length && (
              <TableRow className="hover:bg-transparent">
                <TableCell
                  colSpan={columns.length}
                  className="text-muted-foreground py-10 text-center"
                >
                  {state.q ? `Nothing matches “${state.q}”.` : emptyText}
                </TableCell>
              </TableRow>
            )}
          </TableBody>
        </Table>
        {total > 0 && (
          <div className="text-muted-foreground flex items-center justify-between gap-3 border-t px-4 py-2.5 text-sm">
            <span className="tabular-nums">
              {num(first)}–{num(last)} of {num(total)}
            </span>
            <div className="flex items-center gap-2">
              <span className="hidden tabular-nums sm:inline">
                Page {num(state.page)} of {num(pages)}
              </span>
              <Button
                variant="outline"
                size="icon"
                className="size-8"
                aria-label="Previous page"
                disabled={state.page <= 1}
                onClick={() => onState({ ...state, page: state.page - 1 })}
              >
                <ChevronLeftIcon />
              </Button>
              <Button
                variant="outline"
                size="icon"
                className="size-8"
                aria-label="Next page"
                disabled={state.page >= pages}
                onClick={() => onState({ ...state, page: state.page + 1 })}
              >
                <ChevronRightIcon />
              </Button>
            </div>
          </div>
        )}
      </Card>
    </section>
  );
}
