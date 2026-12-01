// One outside data service the user can connect on the setup page. Each service is one file in
// this folder, listed in catalog.ts. docs/integrations.md explains how to add one.
export type Secret = Record<string, string>;
export type Endpoint = { method: 'GET' | 'POST'; path: RegExp; note: string };
export type IntegrationDef = {
  /** Lower-case id, 2 to 30 of a-z, 0-9 and _. Never change it once users have saved keys. */
  id: string;
  name: string;
  /** A file in ui/logos/, for example 'keepa.png'. Leave out to show the name's initials. */
  logo?: string;
  /** Background for the initials when there is no logo. */
  color?: string;
  /** One plain sentence for the tile: what the user gets. */
  blurb: string;
  /** Where the user finds the key. */
  open: { label: string; url: string };
  /** Plain-language steps between opening the site and pasting. **bold** is allowed. */
  steps: string[];
  /** What the user pastes. The first secret field's last 4 characters are shown back. */
  fields: { name: string; label: string; secret: boolean; default?: string }[];
  /** Shown after a successful connect. */
  done: string;
  /** True when a nightly report downloads this service's data (see docs/integrations.md). */
  syncs: boolean;
  /** Rejects a wrong key before it is saved. Throw AppError with a plain message. */
  check?: (secret: Secret) => Promise<void>;
  /** Live calls Claude may make through the integration_call tool. The engine adds the key. */
  api: {
    base: string;
    docs: string;
    auth: (secret: Secret) => { headers?: Record<string, string>; query?: Record<string, string> };
    allow: Endpoint[];
    /** What Claude should know before calling: cost, limits, required parameters. */
    notes: string;
  };
};
