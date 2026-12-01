import * as React from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { ExternalLinkIcon, Loader2Icon, LockIcon, MailIcon, XIcon } from 'lucide-react';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { ErrorState, PageHeader, PageSkeleton } from '@/components/page';
import { StatusBadge } from '@/components/status';
import { post, api, type Team } from '@/lib/api';

const Step = ({ n, children }: { n: number; children: React.ReactNode }) => (
  <li className="flex gap-3">
    <span className="bg-primary/10 text-primary grid size-6 shrink-0 place-items-center rounded-full text-xs font-semibold">
      {n}
    </span>
    <div className="flex flex-1 flex-col gap-2 pt-0.5 text-sm">{children}</div>
  </li>
);

function TurnOn({ team }: { team: Extract<Team, { on: false }> }) {
  const qc = useQueryClient();
  const enable = useMutation({
    mutationFn: (body: Record<string, FormDataEntryValue>) => post<Team>('/team/enable', body),
    onSuccess: (t) => {
      qc.setQueryData(['team'], t);
      qc.invalidateQueries({ queryKey: ['me'] });
      toast('Email login is on');
    },
  });
  return (
    <Card>
      <CardContent>
        <form
          className="flex flex-col gap-5"
          onSubmit={(e) => {
            e.preventDefault();
            enable.mutate(Object.fromEntries(new FormData(e.currentTarget)));
          }}
        >
          <ol className="flex flex-col gap-5">
            <Step n={1}>
              <span>
                Sign up for <strong>Cloudflare Zero Trust</strong> on the Free plan. Pick any team
                name. Skip this if you have done it before.
              </span>
              <Button asChild variant="outline" size="sm" className="self-start">
                <a href={team.signupPage} target="_blank" rel="noopener noreferrer">
                  Open Zero Trust <ExternalLinkIcon />
                </a>
              </Button>
            </Step>
            <Step n={2}>
              <span>
                Make a key. The Cloudflare page looks busy but is already filled in; change nothing.
                Scroll down, click <strong>Continue to summary</strong>, then{' '}
                <strong>Create token</strong>, and copy the key. Paste it only here, never in a
                chat.
              </span>
              <Button asChild variant="outline" size="sm" className="self-start">
                <a href={team.keyPage} target="_blank" rel="noopener noreferrer">
                  Make the key <ExternalLinkIcon />
                </a>
              </Button>
            </Step>
            <Step n={3}>
              <div className="flex flex-col gap-2">
                <Label htmlFor="team-key">Paste the key here</Label>
                <Input
                  id="team-key"
                  name="key"
                  type="password"
                  required
                  autoComplete="off"
                  spellCheck={false}
                  placeholder="Your key"
                />
              </div>
              <div className="flex flex-col gap-2">
                <Label htmlFor="team-email">Your email</Label>
                <Input id="team-email" name="email" type="email" required autoComplete="email" />
              </div>
            </Step>
          </ol>
          {enable.error && (
            <Alert variant="destructive">
              <AlertDescription>{enable.error.message}</AlertDescription>
            </Alert>
          )}
          <div className="flex items-center justify-between gap-3 border-t pt-4">
            <span className="text-muted-foreground flex items-center gap-1.5 text-xs">
              <LockIcon className="size-3.5" /> The key is stored encrypted in your own Cloudflare
              account.
            </span>
            <Button type="submit" disabled={enable.isPending}>
              {enable.isPending && <Loader2Icon className="animate-spin" />}
              {enable.isPending ? 'Setting up…' : 'Turn on'}
            </Button>
          </div>
        </form>
      </CardContent>
    </Card>
  );
}

function Members({ team }: { team: Extract<Team, { on: true }> }) {
  const qc = useQueryClient();
  const [email, setEmail] = React.useState('');
  const done = (t: Team) => qc.setQueryData(['team'], t);
  const add = useMutation({
    mutationFn: () => post<Team>('/team/add', { email }),
    onSuccess: (t) => {
      done(t);
      toast(`${email} can sign in now`);
      setEmail('');
    },
  });
  const remove = useMutation({
    mutationFn: (e: string) => post<Team>('/team/remove', { email: e }),
    onSuccess: (t, e) => {
      done(t);
      toast(`${e} can no longer sign in`);
    },
  });
  const off = useMutation({
    mutationFn: () => post<Team>('/team/disable'),
    onSuccess: (t) => {
      done(t);
      qc.invalidateQueries({ queryKey: ['me'] });
      toast('Email login is off');
    },
  });
  const error = add.error ?? remove.error ?? off.error;
  return (
    <div className="flex flex-col gap-4">
      <Card>
        <CardContent className="flex flex-col gap-4">
          <div className="flex items-center justify-between gap-3">
            <h2 className="font-semibold">People who can sign in</h2>
            <StatusBadge state="ok" label="Email login on" />
          </div>
          <ul className="divide-y rounded-lg border">
            {team.emails.map((e) => (
              <li key={e} className="flex items-center gap-3 px-3 py-2 text-sm">
                <MailIcon className="text-muted-foreground size-4" />
                <span className="flex-1 truncate">{e}</span>
                <Button
                  variant="ghost"
                  size="icon"
                  aria-label={`Remove ${e}`}
                  disabled={remove.isPending || team.emails.length === 1}
                  onClick={() => remove.mutate(e)}
                >
                  <XIcon />
                </Button>
              </li>
            ))}
          </ul>
          <form
            className="flex gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              add.mutate();
            }}
          >
            <Input
              type="email"
              required
              placeholder="name@company.com"
              aria-label="Email to add"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
            />
            <Button type="submit" disabled={add.isPending}>
              {add.isPending && <Loader2Icon className="animate-spin" />}
              Add
            </Button>
          </form>
          {error && (
            <Alert variant="destructive">
              <AlertDescription>{error.message}</AlertDescription>
            </Alert>
          )}
        </CardContent>
      </Card>
      <p className="text-muted-foreground text-sm">
        To sign in, people open this page’s address, type their email, and enter the code Cloudflare
        emails them. They stay signed in for a month. Removing someone signs them out right away.
      </p>
      <Button
        variant="outline"
        className="self-start"
        disabled={off.isPending}
        onClick={() => off.mutate()}
      >
        {off.isPending && <Loader2Icon className="animate-spin" />}
        Turn off email login
      </Button>
    </div>
  );
}

export function TeamPage() {
  const team = useQuery({ queryKey: ['team'], queryFn: () => api<Team>('/team') });
  if (team.isPending) return <PageSkeleton />;
  if (team.isError) return <ErrorState error={team.error} retry={() => team.refetch()} />;
  return (
    <div className="flex max-w-2xl flex-col gap-6">
      <PageHeader
        title="Team"
        description={
          team.data.on
            ? 'Who can open this setup page.'
            : 'Let your team sign in with their email instead of sign-in links. Takes about five minutes, once.'
        }
      />
      {team.data.on ? <Members team={team.data} /> : <TurnOn team={team.data} />}
    </div>
  );
}
