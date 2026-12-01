import type { IntegrationDef } from './types';
import { keepa } from './keepa';
import { junglescout } from './junglescout';
// Every integration the setup page offers, in the order it shows them.
export const INTEGRATIONS: IntegrationDef[] = [keepa, junglescout];
export const integration = (id: string) => INTEGRATIONS.find((i) => i.id === id);
