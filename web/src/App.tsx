import * as React from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Shell } from '@/components/shell';
import { api, SIGNED_OUT, type Me } from '@/lib/api';
import { useRoute } from '@/lib/router';
import { AccountsPage } from '@/pages/accounts';
import { ChangesPage } from '@/pages/changes';
import { ConnectPage } from '@/pages/connect';
import { DataPage } from '@/pages/data';
import { IntegrationsPage } from '@/pages/integrations';
import { MemoryPage } from '@/pages/memory';
import { ProductsPage } from '@/pages/products';
import { SignedOutPage } from '@/pages/signed-out';
import { StudioPage } from '@/pages/studio';
import { TeamPage } from '@/pages/team';
import { SettingsPage } from '@/pages/settings';

const PAGES = {
  accounts: AccountsPage,
  products: ProductsPage,
  studio: StudioPage,
  connect: ConnectPage,
  data: DataPage,
  memory: MemoryPage,
  changes: ChangesPage,
  integrations: IntegrationsPage,
  team: TeamPage,
  settings: SettingsPage,
} as const;

export function App() {
  const { name, params } = useRoute();
  const qc = useQueryClient();
  const [signedOut, setSignedOut] = React.useState(false);
  React.useEffect(() => {
    const onSignedOut = () => {
      setSignedOut(true);
      qc.clear();
    };
    window.addEventListener(SIGNED_OUT, onSignedOut);
    return () => window.removeEventListener(SIGNED_OUT, onSignedOut);
  }, [qc]);
  React.useEffect(() => {
    window.scrollTo(0, 0);
  }, [name]);
  if (signedOut) return <SignedOutPage />;
  const key = (name in PAGES ? name : 'accounts') as keyof typeof PAGES;
  const Page = PAGES[key];
  const signOut = async () => {
    const me = await api<Me>('/me').catch(() => null);
    await api('/signout', { method: 'POST' }).catch(() => {});
    // Behind Cloudflare Access, the Access login must end too or the next visit signs in again.
    if (me?.access) {
      location.href = '/cdn-cgi/access/logout';
      return;
    }
    setSignedOut(true);
    qc.clear();
  };
  return (
    <Shell active={key} onSignOut={signOut}>
      {/* A new key per route and account resets page-local state such as the connect steps. */}
      <Page key={key + params.get('id')} params={params} />
    </Shell>
  );
}
