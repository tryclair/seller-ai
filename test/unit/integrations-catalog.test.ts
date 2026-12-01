import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { INTEGRATIONS } from '../../src/integrations/catalog';
// Guards every entry, including ones Claude adds later by following docs/integrations.md.
describe('integration catalog', () => {
  it('has unique, valid ids', () => {
    const ids = INTEGRATIONS.map((i) => i.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const id of ids) expect(id).toMatch(/^[a-z0-9_]{2,30}$/);
  });
  for (const def of INTEGRATIONS)
    it(`${def.id} is complete and safe`, () => {
      if (def.logo) {
        expect(def.logo).toMatch(/^[a-z0-9_-]{1,40}\.(png|svg)$/);
        expect(existsSync(join(__dirname, '../../web/public/logos', def.logo))).toBe(true);
      }
      expect(def.blurb.length).toBeGreaterThan(10);
      expect(def.open.url).toMatch(/^https:\/\//);
      expect(def.steps.length).toBeGreaterThan(0);
      expect(def.fields.filter((f) => f.secret).length).toBeGreaterThan(0);
      expect(def.api.base).toMatch(/^https:\/\/[^/]+$|^https:\/\/[^/]+\/[^?#]*[^/]$/);
      expect(def.api.docs).toMatch(/^https:\/\//);
      expect(def.api.allow.length).toBeGreaterThan(0);
      for (const e of def.api.allow) {
        // Anchored both ends, so a path can never reach past what is listed.
        expect(e.path.source.startsWith('^\\/')).toBe(true);
        expect(e.path.source.endsWith('$')).toBe(true);
        expect(e.note.length).toBeGreaterThan(5);
      }
      const sample = Object.fromEntries(def.fields.map((f) => [f.name, 'secret-value-123']));
      const auth = def.api.auth(sample);
      expect(Object.keys({ ...auth.headers, ...auth.query }).length).toBeGreaterThan(0);
    });
});
