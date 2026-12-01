import { describe, it, expect } from 'vitest';
import { consentCSP } from '../../src/auth/consent';
describe('consent page CSP', () => {
  it('allows the client callback origin so the post-login redirect is not blocked', () => {
    expect(consentCSP('https://claude.ai/api/mcp/auth_callback?x=1')).toContain(
      "form-action 'self' https://claude.ai;",
    );
  });
  it('allows a native app scheme', () => {
    expect(consentCSP('cursor://anysphere.cursor-mcp/oauth/callback')).toContain(
      "form-action 'self' cursor:;",
    );
  });
  it('falls back to self for a bad redirect', () => {
    expect(consentCSP('not a url; script-src *')).toContain("form-action 'self';");
  });
});
