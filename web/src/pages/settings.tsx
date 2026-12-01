import * as React from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import {
  CheckIcon,
  CopyIcon,
  EyeIcon,
  KeyRoundIcon,
  Loader2Icon,
  MegaphoneIcon,
  PlugIcon,
  StoreIcon,
} from 'lucide-react';
import { Checkbox } from '@/components/ui/checkbox';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { ErrorState, PageHeader, PageSkeleton } from '@/components/page';
import { api, post, type Settings } from '@/lib/api';

function Copy({ value, label }: { value: string; label: string }) {
  const [done, setDone] = React.useState(false);
  return (
    <Button
      type="button"
      variant="outline"
      size="sm"
      aria-label={'Copy ' + label}
      onClick={async () => {
        await navigator.clipboard.writeText(value);
        setDone(true);
        setTimeout(() => setDone(false), 1500);
      }}
    >
      {done ? <CheckIcon /> : <CopyIcon />} {done ? 'Copied' : 'Copy'}
    </Button>
  );
}

function License({ s }: { s: Settings }) {
  const qc = useQueryClient();
  const [value, setValue] = React.useState('');
  const save = useMutation({
    mutationFn: () => post('/settings', { license: value.trim() }),
    onSuccess: () => {
      setValue('');
      toast('License saved');
      qc.invalidateQueries({ queryKey: ['settings'] });
      qc.invalidateQueries({ queryKey: ['me'] });
    },
  });
  return (
    <Card>
      <CardContent className="flex flex-col gap-4 p-6">
        <div className="flex items-start gap-3">
          <span className="bg-primary/10 text-primary grid size-9 shrink-0 place-items-center rounded-lg">
            <KeyRoundIcon className="size-4" />
          </span>
          <div>
            <h2 className="font-semibold">License key</h2>
            <p className="text-muted-foreground text-sm">
              Use Clair's approved Amazon apps. Quickest to start. Your data never leaves your
              install; only short-lived access tokens are exchanged.
            </p>
          </div>
        </div>
        {s.ownApp && (
          <Alert variant="info">
            <AlertDescription>
              This install has its own Amazon app keys. It does not need a license.
            </AlertDescription>
          </Alert>
        )}
        {s.license && (
          <div className="bg-muted flex items-center gap-2 rounded-lg px-4 py-3 text-sm">
            <CheckIcon className="text-success size-4" />
            <span>
              Saved, ending in <span className="font-mono">{s.license.hint}</span>
              {s.license.source === 'install' ? ' (set at install)' : ''}
            </span>
          </div>
        )}
        <form
          className="flex flex-col gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            if (value.trim()) save.mutate();
          }}
        >
          <Label htmlFor="license">{s.license ? 'Replace it' : 'Paste your license key'}</Label>
          <div className="flex gap-2">
            <Input
              id="license"
              type="password"
              autoComplete="off"
              placeholder="si_…"
              value={value}
              onChange={(e) => setValue(e.target.value)}
            />
            <Button type="submit" disabled={!value.trim() || save.isPending}>
              {save.isPending && <Loader2Icon className="animate-spin" />} Save
            </Button>
          </div>
          {save.error && <p className="text-destructive text-sm">{save.error.message}</p>}
        </form>
        {s.brokerUrl && (
          <p className="text-muted-foreground text-xs">Amazon connection service: {s.brokerUrl}</p>
        )}
      </CardContent>
    </Card>
  );
}

type Field = { name: string; label: string; secret?: boolean; placeholder: string };
function AppForm({
  title,
  text,
  icon: Icon,
  group,
  saved,
  fields,
  draft,
  callbackUrl,
  steps,
}: {
  title: string;
  text: string;
  icon: typeof StoreIcon;
  group: 'adsApp' | 'spApp';
  saved: { clientId: string; secretHint: string; appId?: string } | null;
  fields: Field[];
  draft?: boolean;
  callbackUrl: string;
  steps: string[];
}) {
  const qc = useQueryClient();
  const [editing, setEditing] = React.useState(!saved);
  const [values, setValues] = React.useState<Record<string, string>>({});
  const [isDraft, setDraft] = React.useState(draft ?? true);
  const done = () => {
    qc.invalidateQueries({ queryKey: ['settings'] });
    qc.invalidateQueries({ queryKey: ['me'] });
  };
  const save = useMutation({
    mutationFn: () =>
      post('/settings', {
        [group]: { ...values, ...(group === 'spApp' ? { draft: isDraft } : {}) },
      }),
    onSuccess: () => {
      setValues({});
      setEditing(false);
      toast(title + ' saved');
      done();
    },
  });
  const remove = useMutation({
    mutationFn: () =>
      api('/settings/' + (group === 'adsApp' ? 'ads_app' : 'sp_app'), { method: 'DELETE' }),
    onSuccess: () => {
      setEditing(true);
      done();
    },
  });
  return (
    <div className="flex flex-col gap-4 rounded-lg border p-5">
      <div className="flex items-start gap-3">
        <Icon className="text-muted-foreground mt-0.5 size-4" />
        <div className="flex-1">
          <h3 className="text-sm font-semibold">{title}</h3>
          <p className="text-muted-foreground text-sm">{text}</p>
        </div>
      </div>
      {saved && !editing ? (
        <div className="flex flex-col gap-3">
          <div className="bg-muted flex flex-col gap-1 rounded-lg px-4 py-3 text-sm">
            <span className="flex items-center gap-2">
              <CheckIcon className="text-success size-4" /> Saved
            </span>
            <span className="text-muted-foreground font-mono text-xs break-all">
              {saved.clientId}
            </span>
            {saved.appId && (
              <span className="text-muted-foreground font-mono text-xs break-all">
                {saved.appId}
              </span>
            )}
            <span className="text-muted-foreground text-xs">
              Secret ending in <span className="font-mono">{saved.secretHint}</span>
            </span>
          </div>
          <div className="flex gap-2">
            <Button variant="outline" size="sm" onClick={() => setEditing(true)}>
              Replace
            </Button>
            <Button
              variant="ghost"
              size="sm"
              onClick={() => remove.mutate()}
              disabled={remove.isPending}
            >
              Remove
            </Button>
          </div>
        </div>
      ) : (
        <form
          className="flex flex-col gap-4"
          onSubmit={(e) => {
            e.preventDefault();
            save.mutate();
          }}
        >
          <ol className="text-muted-foreground flex list-decimal flex-col gap-1.5 pl-5 text-sm">
            {steps.map((t) => (
              <li key={t}>{t}</li>
            ))}
          </ol>
          <div className="flex flex-col gap-2">
            <Label>Allowed return address</Label>
            <div className="flex gap-2">
              <Input readOnly value={callbackUrl} className="font-mono text-xs" />
              <Copy value={callbackUrl} label="return address" />
            </div>
          </div>
          {fields.map((f) => (
            <div key={f.name} className="flex flex-col gap-2">
              <Label htmlFor={group + f.name}>{f.label}</Label>
              <Input
                id={group + f.name}
                required
                type={f.secret ? 'password' : 'text'}
                autoComplete="off"
                placeholder={f.placeholder}
                value={values[f.name] ?? ''}
                onChange={(e) => setValues({ ...values, [f.name]: e.target.value })}
              />
            </div>
          ))}
          {group === 'spApp' && (
            <label className="flex items-center gap-2 text-sm">
              <Checkbox checked={isDraft} onCheckedChange={(v) => setDraft(v === true)} />
              My app is not listed on the Amazon Appstore (a draft or private app)
            </label>
          )}
          {save.error && <p className="text-destructive text-sm">{save.error.message}</p>}
          <div className="flex gap-2">
            <Button type="submit" disabled={save.isPending}>
              {save.isPending && <Loader2Icon className="animate-spin" />} Save
            </Button>
            {saved && (
              <Button type="button" variant="ghost" onClick={() => setEditing(false)}>
                Cancel
              </Button>
            )}
          </div>
        </form>
      )}
    </div>
  );
}

function OwnApps({ s }: { s: Settings }) {
  return (
    <Card>
      <CardContent className="flex flex-col gap-4 p-6">
        <div className="flex items-start gap-3">
          <span className="bg-primary/10 text-primary grid size-9 shrink-0 place-items-center rounded-lg">
            <StoreIcon className="size-4" />
          </span>
          <div>
            <h2 className="font-semibold">Your own Amazon apps</h2>
            <p className="text-muted-foreground text-sm">
              Use Amazon developer apps you registered yourself. Nothing goes through Clair. Add one
              or both; each account type uses its own app, and anything without one uses the
              license.
            </p>
          </div>
        </div>
        <AppForm
          title="Amazon Ads API app"
          text="For Sponsored Products, Brands and Display."
          icon={MegaphoneIcon}
          group="adsApp"
          saved={s.adsApp}
          callbackUrl={s.callbackUrl}
          steps={[
            'In the Amazon Developer Console, open your Login with Amazon security profile (the one approved for the Ads API).',
            'Under Web Settings, add the return address below to "Allowed Return URLs".',
            'Copy the client ID and client secret here.',
          ]}
          fields={[
            { name: 'clientId', label: 'Client ID', placeholder: 'amzn1.application-oa2-client.…' },
            { name: 'clientSecret', label: 'Client secret', secret: true, placeholder: '' },
          ]}
        />
        <AppForm
          title="Selling Partner API app"
          text="For Seller Central and Vendor Central."
          icon={StoreIcon}
          group="spApp"
          saved={s.spApp}
          draft={s.spApp?.draft}
          callbackUrl={s.callbackUrl}
          steps={[
            'In Seller Central, open Apps and Services, then Develop Apps, and edit your app.',
            'Set the OAuth redirect URI to the return address below.',
            'Copy the app ID, and the LWA client ID and client secret, here.',
          ]}
          fields={[
            { name: 'appId', label: 'App ID', placeholder: 'amzn1.sp.solution.…' },
            {
              name: 'clientId',
              label: 'LWA client ID',
              placeholder: 'amzn1.application-oa2-client.…',
            },
            { name: 'clientSecret', label: 'LWA client secret', secret: true, placeholder: '' },
          ]}
        />
        {!s.callbackUrl.startsWith('https://') &&
          !/^http:\/\/localhost[:/]/.test(s.callbackUrl) && (
            <Alert variant="warning">
              <AlertDescription>
                Amazon needs an https:// return address. Open this page through your https address,
                or set PUBLIC_URL, or paste a refresh token on the Connect page instead.
              </AlertDescription>
            </Alert>
          )}
      </CardContent>
    </Card>
  );
}

// Shows only the way this install already uses to reach Amazon. The other way stays one click
// away, for someone who wants to switch or mix (their own Ads app, the license for the rest).
function AmazonAccess({ s }: { s: Settings }) {
  const hasLicense = !!s.license,
    hasApps = !!(s.adsApp || s.spApp);
  const [showOther, setShowOther] = React.useState(false);
  const other = (label: string) => (
    <button
      type="button"
      className="text-muted-foreground self-start text-sm underline"
      onClick={() => setShowOther(true)}
    >
      {label}
    </button>
  );
  if (hasLicense && !hasApps && !showOther)
    return (
      <>
        <License s={s} />
        {other('Use your own Amazon apps instead')}
      </>
    );
  if (hasApps && !hasLicense && !showOther)
    return (
      <>
        <OwnApps s={s} />
        {other('Use a license key instead')}
      </>
    );
  return (
    <>
      <License s={s} />
      <OwnApps s={s} />
    </>
  );
}

function ConnectAI({ s }: { s: Settings }) {
  const [key, setKey] = React.useState<string | null>(null);
  const reveal = useMutation({
    mutationFn: () => post<{ key: string }>('/settings/mcp-key'),
    onSuccess: (r) => setKey(r.key),
  });
  return (
    <Card>
      <CardContent className="flex flex-col gap-4 p-6">
        <div className="flex items-start gap-3">
          <span className="bg-primary/10 text-primary grid size-9 shrink-0 place-items-center rounded-lg">
            <PlugIcon className="size-4" />
          </span>
          <div>
            <h2 className="font-semibold">Connect your AI app</h2>
            <p className="text-muted-foreground text-sm">
              Add this install to Claude (or any app that supports MCP) so it can read your data.
            </p>
          </div>
        </div>
        <div className="flex flex-col gap-2">
          <Label>Address</Label>
          <div className="flex gap-2">
            <Input readOnly value={s.mcpUrl} className="font-mono" />
            <Copy value={s.mcpUrl} label="address" />
          </div>
        </div>
        <div className="flex flex-col gap-2">
          <Label>Access key</Label>
          {key ? (
            <div className="flex gap-2">
              <Input readOnly value={key} className="font-mono" />
              <Copy value={key} label="access key" />
            </div>
          ) : (
            <div>
              <Button variant="outline" onClick={() => reveal.mutate()} disabled={reveal.isPending}>
                <EyeIcon /> Show the key
              </Button>
            </div>
          )}
        </div>
        <ul className="text-muted-foreground flex list-disc flex-col gap-1.5 pl-5 text-sm">
          <li>
            <span className="text-foreground font-medium">Claude Code:</span>{' '}
            <span className="font-mono text-xs">
              claude mcp add --transport http seller-ai {s.mcpUrl} --header "Authorization: Bearer
              &lt;key&gt;"
            </span>
          </li>
          <li>
            <span className="text-foreground font-medium">Claude on the web or desktop:</span> add a
            custom connector with the address above. When it asks you to sign in, paste the key.
            This needs an address other people can reach, not localhost.
          </li>
        </ul>
      </CardContent>
    </Card>
  );
}

export function SettingsPage() {
  const settings = useQuery({ queryKey: ['settings'], queryFn: () => api<Settings>('/settings') });
  if (settings.error) return <ErrorState error={settings.error} retry={() => settings.refetch()} />;
  if (!settings.data) return <PageSkeleton />;
  return (
    <>
      <PageHeader
        title="Settings"
        description="How this install reaches Amazon, and how to connect your AI app."
      />
      <div className="flex flex-col gap-6">
        <AmazonAccess s={settings.data} />
        <ConnectAI s={settings.data} />
      </div>
    </>
  );
}
