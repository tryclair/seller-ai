import * as React from 'react';
import { useQuery } from '@tanstack/react-query';
import {
  BlocksIcon,
  BookOpenTextIcon,
  DatabaseIcon,
  GitPullRequestArrowIcon,
  ImagesIcon,
  LogOutIcon,
  MenuIcon,
  MonitorIcon,
  MoonIcon,
  PackageIcon,
  StoreIcon,
  SettingsIcon,
  SunIcon,
  UsersIcon,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Sheet, SheetContent, SheetTitle, SheetTrigger } from '@/components/ui/sheet';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { api, type ChangeSet } from '@/lib/api';
import { useTheme, type Theme } from '@/lib/theme';
import { cn } from '@/lib/utils';

const NAV = [
  ['accounts', 'Accounts', StoreIcon],
  ['products', 'Products', PackageIcon],
  ['studio', 'Studio', ImagesIcon],
  ['data', 'Data', DatabaseIcon],
  ['changes', 'Changes', GitPullRequestArrowIcon],
  ['memory', 'Memory', BookOpenTextIcon],
  ['integrations', 'Integrations', BlocksIcon],
  ['team', 'Team', UsersIcon],
  ['settings', 'Settings', SettingsIcon],
] as const;

export function Logo({ className }: { className?: string }) {
  return (
    <a
      href="#/accounts"
      className={cn('flex items-center gap-2.5 font-semibold tracking-tight', className)}
    >
      <span className="bg-primary text-primary-foreground grid size-8 place-items-center rounded-lg shadow-sm">
        <span className="size-3.5 rounded-[3px] border-2 border-current" />
      </span>
      Sellerinfra
    </a>
  );
}

function Nav({ active, onNavigate }: { active: string; onNavigate?: () => void }) {
  const changes = useQuery({ queryKey: ['changes'], queryFn: () => api<ChangeSet[]>('/changes') });
  const waiting = changes.data?.filter((c) => c.status === 'proposed').length ?? 0;
  return (
    <nav aria-label="Main" className="flex flex-col gap-0.5">
      {NAV.map(([name, label, Icon]) => {
        const current = active === name || (active === 'connect' && name === 'accounts');
        return (
          <a
            key={name}
            href={`#/${name}`}
            onClick={onNavigate}
            aria-current={current ? 'page' : undefined}
            className={cn(
              'text-muted-foreground hover:bg-accent hover:text-foreground flex h-9 items-center gap-3 rounded-md px-3 text-sm font-medium transition-colors',
              current && 'bg-card text-foreground ring-border shadow-xs ring-1',
            )}
          >
            <Icon className={cn('size-4', current && 'text-primary')} />
            <span className="flex-1">{label}</span>
            {name === 'changes' && waiting > 0 && (
              <span className="bg-primary text-primary-foreground grid h-5 min-w-5 place-items-center rounded-full px-1.5 text-[11px] font-semibold tabular-nums">
                {waiting}
              </span>
            )}
          </a>
        );
      })}
    </nav>
  );
}

const THEMES: [Theme, string, React.ElementType][] = [
  ['light', 'Light', SunIcon],
  ['dark', 'Dark', MoonIcon],
  ['system', 'System', MonitorIcon],
];
function Footer({ onSignOut }: { onSignOut: () => void }) {
  const [theme, setTheme] = useTheme();
  const Current = THEMES.find(([t]) => t === theme)![2];
  return (
    <div className="flex items-center gap-1">
      <Button
        variant="ghost"
        size="sm"
        className="text-muted-foreground flex-1 justify-start"
        onClick={onSignOut}
      >
        <LogOutIcon />
        Sign out
      </Button>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button
            variant="ghost"
            size="icon"
            className="text-muted-foreground size-8"
            aria-label="Theme"
          >
            <Current />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuLabel>Theme</DropdownMenuLabel>
          <DropdownMenuRadioGroup value={theme} onValueChange={(v) => setTheme(v as Theme)}>
            {THEMES.map(([t, label]) => (
              <DropdownMenuRadioItem key={t} value={t}>
                {label}
              </DropdownMenuRadioItem>
            ))}
          </DropdownMenuRadioGroup>
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );
}

export function Shell({
  active,
  onSignOut,
  children,
}: {
  active: string;
  onSignOut: () => void;
  children: React.ReactNode;
}) {
  const [open, setOpen] = React.useState(false);
  return (
    <div className="min-h-dvh lg:pl-60">
      <aside className="bg-sidebar fixed inset-y-0 left-0 hidden w-60 flex-col border-r px-3 py-4 lg:flex">
        <Logo className="px-2 pb-6" />
        <Nav active={active} />
        <div className="mt-auto border-t pt-3">
          <Footer onSignOut={onSignOut} />
        </div>
      </aside>
      <header className="bg-background/85 sticky top-0 z-30 flex h-14 items-center gap-3 border-b px-4 backdrop-blur lg:hidden">
        <Sheet open={open} onOpenChange={setOpen}>
          <SheetTrigger asChild>
            <Button variant="ghost" size="icon" aria-label="Open menu">
              <MenuIcon />
            </Button>
          </SheetTrigger>
          <SheetContent className="px-3 py-4" aria-describedby={undefined}>
            <SheetTitle className="sr-only">Menu</SheetTitle>
            <Logo className="px-2 pb-6" />
            <Nav active={active} onNavigate={() => setOpen(false)} />
            <div className="mt-auto border-t pt-3">
              <Footer onSignOut={onSignOut} />
            </div>
          </SheetContent>
        </Sheet>
        <Logo />
      </header>
      <main className="mx-auto flex w-full max-w-6xl flex-col gap-6 px-4 py-6 sm:px-8 sm:py-10">
        {children}
      </main>
    </div>
  );
}
