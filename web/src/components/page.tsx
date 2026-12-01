import * as React from 'react';
import { AlertCircleIcon, ChevronRightIcon } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import type { Account } from '@/lib/api';
import { flag } from '@/lib/format';
import { cn } from '@/lib/utils';

export function PageHeader({
  title,
  description,
  crumbs,
  actions,
}: {
  title: React.ReactNode;
  description?: React.ReactNode;
  crumbs?: [string, string?][];
  actions?: React.ReactNode;
}) {
  return (
    <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
      <div className="min-w-0">
        {crumbs && (
          <nav
            aria-label="Breadcrumb"
            className="text-muted-foreground mb-2 flex items-center gap-1 text-sm"
          >
            {crumbs.map(([label, link], i) => (
              <React.Fragment key={label}>
                {i > 0 && <ChevronRightIcon className="size-3.5" />}
                {link ? (
                  <a href={link} className="hover:text-foreground transition-colors">
                    {label}
                  </a>
                ) : (
                  <span className="text-foreground">{label}</span>
                )}
              </React.Fragment>
            ))}
          </nav>
        )}
        <h1 className="text-2xl font-semibold tracking-tight">{title}</h1>
        {description && <p className="text-muted-foreground mt-1 text-sm">{description}</p>}
      </div>
      {actions && <div className="flex shrink-0 flex-wrap items-center gap-2">{actions}</div>}
    </div>
  );
}

export function EmptyState({
  icon: Icon,
  title,
  children,
  action,
  className,
}: {
  icon: React.ElementType;
  title: string;
  children?: React.ReactNode;
  action?: React.ReactNode;
  className?: string;
}) {
  return (
    <Card
      className={cn('items-center border-dashed px-6 py-12 text-center shadow-none', className)}
    >
      <div className="bg-primary/10 text-primary mb-4 grid size-11 place-items-center rounded-full">
        <Icon className="size-5" />
      </div>
      <h3 className="font-semibold">{title}</h3>
      {children && <div className="text-muted-foreground mt-1 max-w-md text-sm">{children}</div>}
      {action && <div className="mt-5">{action}</div>}
    </Card>
  );
}

export function ErrorState({ error, retry }: { error: Error; retry: () => void }) {
  return (
    <EmptyState
      icon={AlertCircleIcon}
      title="This page didn’t load"
      action={
        <Button variant="outline" onClick={retry}>
          Try again
        </Button>
      }
    >
      {error.message}
    </EmptyState>
  );
}

export function PageSkeleton() {
  return (
    <div className="flex flex-col gap-6" aria-busy="true" aria-label="Loading">
      <div className="space-y-2">
        <Skeleton className="h-7 w-48" />
        <Skeleton className="h-4 w-80 max-w-full" />
      </div>
      <div className="grid gap-4 sm:grid-cols-3">
        {[0, 1, 2].map((i) => (
          <Skeleton key={i} className="h-24 rounded-xl" />
        ))}
      </div>
      <Skeleton className="h-64 rounded-xl" />
    </div>
  );
}

export function AccountPicker({
  accounts,
  value,
  onChange,
}: {
  accounts: Account[];
  value: string;
  onChange: (id: string) => void;
}) {
  return (
    <Select value={value} onValueChange={onChange}>
      <SelectTrigger aria-label="Account" className="w-full sm:w-72">
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {accounts.map((a) => (
          <SelectItem key={a.id} value={a.id}>
            <span aria-hidden="true">{flag(a.country)}</span> {a.name}
            <span className="text-muted-foreground">· {a.type}</span>
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}
