import { useQuery } from '@tanstack/react-query';
import { BookOpenTextIcon, CalendarDaysIcon, FileTextIcon, UserRoundIcon } from 'lucide-react';
import { Card } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import { AccountPicker, EmptyState, ErrorState, PageHeader, PageSkeleton } from '@/components/page';
import { api, type Account, type MemoryFiles } from '@/lib/api';
import { fmtDay, fmtTime } from '@/lib/format';
import { renderMarkdown } from '@/lib/markdown.js';
import { go, href } from '@/lib/router';
import { cn } from '@/lib/utils';

// The two account files always show, so it is clear what Claude keeps even before it writes them.
const TOP = [
  [
    'profile.md',
    'profile',
    'Your profile',
    UserRoundIcon,
    'Claude asks about your business, goals, targets and costs once your data has synced, and saves your answers here.',
  ],
  [
    'account.md',
    'account',
    'Account summary',
    FileTextIcon,
    'Claude writes a summary of this account here after it first looks at your data, and keeps it up to date.',
  ],
] as const;

const dayLabel = (file: string) =>
  new Date(file.slice(0, 10) + 'T00:00:00').toLocaleDateString([], {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  });

function FileButton({
  active,
  onClick,
  icon: Icon,
  title,
  sub,
  muted,
}: {
  active: boolean;
  onClick: () => void;
  icon: React.ElementType;
  title: string;
  sub?: string;
  muted?: boolean;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-current={active}
      className={cn(
        'hover:bg-accent flex w-full cursor-pointer items-center gap-3 rounded-md px-2.5 py-2 text-left text-sm transition-colors',
        active && 'bg-accent text-accent-foreground font-medium',
        muted && !active && 'text-muted-foreground',
      )}
    >
      <Icon className={cn('size-4 shrink-0', active ? 'text-primary' : 'text-muted-foreground')} />
      <span className="flex-1 truncate">{title}</span>
      {sub && <span className="text-muted-foreground text-xs font-normal">{sub}</span>}
    </button>
  );
}

function Document({ accountId, name }: { accountId: string; name: string }) {
  const file = useQuery({
    queryKey: ['memory-file', accountId, name],
    queryFn: () =>
      api<{ name: string; text: string; updated: string }>(
        `/memory/file?accountId=${encodeURIComponent(accountId)}&name=${encodeURIComponent(name)}`,
      ),
  });
  if (file.error) return <p className="text-destructive text-sm">{file.error.message}</p>;
  if (!file.data)
    return (
      <div className="space-y-3">
        <Skeleton className="h-6 w-1/2" />
        <Skeleton className="h-4 w-full" />
        <Skeleton className="h-4 w-5/6" />
        <Skeleton className="h-4 w-2/3" />
      </div>
    );
  return (
    <>
      <div className="text-muted-foreground mb-5 flex items-center gap-2 border-b pb-4 text-xs">
        <span className="font-mono">{file.data.name}</span>·
        <span>
          Updated {fmtDay(file.data.updated.slice(0, 10))}, {fmtTime(file.data.updated)}
        </span>
      </div>
      <div
        className="prose-md"
        dangerouslySetInnerHTML={{ __html: renderMarkdown(file.data.text) }}
      />
    </>
  );
}

export function MemoryPage({ params }: { params: URLSearchParams }) {
  const accounts = useQuery({ queryKey: ['accounts'], queryFn: () => api<Account[]>('/accounts') });
  const accountId = params.get('account') || accounts.data?.[0]?.id || '';
  const files = useQuery({
    queryKey: ['memory', accountId],
    queryFn: () => api<MemoryFiles>('/memory?accountId=' + encodeURIComponent(accountId)),
    enabled: !!accountId,
  });
  const error = accounts.error || files.error;
  if (error)
    return <ErrorState error={error} retry={() => (accounts.refetch(), files.refetch())} />;
  if (accounts.data && !accounts.data.length)
    return (
      <>
        <PageHeader title="Memory" />
        <EmptyState icon={BookOpenTextIcon} title="Nothing remembered yet">
          Memory starts once an account is connected and you ask Claude your first question.
        </EmptyState>
      </>
    );
  if (!accounts.data || !files.data) return <PageSkeleton />;
  const f = files.data;
  const all = ['profile.md', 'account.md', ...f.days];
  const wanted = params.get('file');
  const name =
    wanted && all.includes(wanted) ? wanted : f.profile ? 'profile.md' : f.days[0] || 'profile.md';
  const open = (file: string) => go(href('memory', { account: accountId, file }));
  const top = TOP.find(([file]) => file === name);
  const TopIcon = top?.[3] ?? FileTextIcon;
  return (
    <>
      <PageHeader
        title="Memory"
        description="What Claude has noted for this account, as it wrote it."
        actions={
          <AccountPicker
            accounts={accounts.data}
            value={accountId}
            onChange={(id) => go(href('memory', { account: id }))}
          />
        }
      />
      <div className="grid items-start gap-4 md:grid-cols-[260px_minmax(0,1fr)]">
        <Card className="gap-4 p-2 md:sticky md:top-6">
          <div>
            <div className="text-muted-foreground px-2.5 pt-2 pb-1 text-xs font-medium">
              Account
            </div>
            {TOP.map(([file, key, title, Icon]) => (
              <FileButton
                key={file}
                active={name === file}
                onClick={() => open(file)}
                icon={Icon}
                title={title}
                sub={f[key] ? undefined : 'Not yet'}
                muted={!f[key]}
              />
            ))}
          </div>
          <div>
            <div className="text-muted-foreground px-2.5 pt-1 pb-1 text-xs font-medium">
              Daily log
            </div>
            {f.days.length ? (
              <div className="max-h-[50vh] overflow-y-auto">
                {f.days.map((d) => (
                  <FileButton
                    key={d}
                    active={name === d}
                    onClick={() => open(d)}
                    icon={CalendarDaysIcon}
                    title={dayLabel(d)}
                  />
                ))}
              </div>
            ) : (
              <p className="text-muted-foreground px-2.5 py-2 text-sm">Nothing logged yet.</p>
            )}
          </div>
        </Card>
        <Card className="min-h-80 p-6 sm:p-8">
          {top && !f[top[1]] ? (
            <div className="flex flex-col items-center py-12 text-center">
              <div className="bg-muted text-muted-foreground mb-4 grid size-11 place-items-center rounded-full">
                <TopIcon className="size-5" />
              </div>
              <h3 className="font-semibold">Nothing saved yet</h3>
              <p className="text-muted-foreground mt-1 max-w-sm text-sm">{top[4]}</p>
            </div>
          ) : (
            <Document accountId={accountId} name={name} />
          )}
        </Card>
      </div>
    </>
  );
}
