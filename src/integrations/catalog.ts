import type { IntegrationDef } from './types';
import { keepa } from './keepa';
import { junglescout } from './junglescout';
import { gemini } from './gemini';
import { openai } from './openai';
// Every integration the setup page offers, in the order it shows them.
export const INTEGRATIONS: IntegrationDef[] = [keepa, junglescout, gemini, openai];
export const integration = (id: string) => INTEGRATIONS.find((i) => i.id === id);
