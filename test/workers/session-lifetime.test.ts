import { describe, it, expect } from 'vitest';
import { REFRESH_TOKEN_TTL } from '../../src/auth/oauth';
import { sessionCookie } from '../../src/ui/auth';
const DAY = 24 * 3600;
describe('sign-in lifetimes', () => {
  it('keeps Claude connected for 90 days', () => {
    expect(REFRESH_TOKEN_TTL).toBe(90 * DAY);
  });
  it('keeps the setup page signed in for 90 days', () => {
    expect(sessionCookie('x')).toContain(`Max-Age=${90 * DAY}`);
  });
});
