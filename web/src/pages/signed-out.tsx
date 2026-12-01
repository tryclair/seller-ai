import * as React from 'react';
import { useQuery } from '@tanstack/react-query';
import { KeyRoundIcon, Loader2Icon, MessageSquareTextIcon } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Logo } from '@/components/shell';

// Signs in with the owner password when the install has one, else explains the one-time link.
export function SignedOutPage() {
  const expired = new URLSearchParams(location.search).get('signin') === 'expired';
  const options = useQuery({
    queryKey: ['signin-options'],
    queryFn: () =>
      fetch('/ui/api/signin-options', { credentials: 'same-origin' }).then(
        (r) => r.json() as Promise<{ password: boolean }>,
      ),
  });
  const [password, setPassword] = React.useState('');
  const [error, setError] = React.useState('');
  const [busy, setBusy] = React.useState(false);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError('');
    const r = await fetch('/ui/api/signin', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'content-type': 'application/json', 'x-sellerinfra': '1' },
      body: JSON.stringify({ password }),
    }).catch(() => null);
    setBusy(false);
    if (r?.ok) {
      location.replace('/');
      return;
    }
    const body = await r?.json().catch(() => null);
    setError(body?.error?.message ?? 'Could not sign in. Try again.');
  };
  const withPassword = options.data?.password;
  return (
    <div className="grid min-h-dvh place-items-center bg-[radial-gradient(ellipse_at_top,var(--accent),transparent_60%)] px-4">
      <div className="flex w-full max-w-md flex-col items-center gap-8">
        <Logo className="text-lg" />
        <Card className="w-full items-center gap-0 px-8 py-10 text-center shadow-lg">
          <span className="bg-primary/10 text-primary mb-5 grid size-12 place-items-center rounded-full">
            <KeyRoundIcon className="size-5" />
          </span>
          <h1 className="text-xl font-semibold tracking-tight">
            {expired ? 'That sign-in link has been used or expired' : 'Sign in to your setup page'}
          </h1>
          {withPassword ? (
            <form className="mt-6 flex w-full flex-col gap-3 text-left" onSubmit={submit}>
              <Label htmlFor="password">Owner password</Label>
              <Input
                id="password"
                type="password"
                autoComplete="current-password"
                autoFocus
                value={password}
                onChange={(e) => setPassword(e.target.value)}
              />
              {error && <p className="text-destructive text-sm">{error}</p>}
              <Button type="submit" disabled={!password || busy}>
                {busy && <Loader2Icon className="animate-spin" />} Sign in
              </Button>
            </form>
          ) : (
            <>
              <p className="text-muted-foreground mt-2 text-sm">
                Each link works once, for 15 minutes. Ask Claude for a new one:
              </p>
              <div className="bg-muted mt-5 flex w-full items-start gap-3 rounded-lg p-4 text-left text-sm">
                <MessageSquareTextIcon className="text-primary mt-0.5 size-4 shrink-0" />
                <span>“Give me a sign-in link for my Sellerinfra setup page.”</span>
              </div>
            </>
          )}
        </Card>
      </div>
    </div>
  );
}
