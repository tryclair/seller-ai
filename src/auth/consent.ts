// Browsers apply form-action to the redirect after the POST, so the client's
// callback must be allowed too, or the 302 back to the app is blocked.
export function consentCSP(redirectUri: string) {
  let target = '';
  try {
    const url = new URL(redirectUri);
    if (url.protocol === 'https:' || url.protocol === 'http:') target = ' ' + url.origin;
    else if (/^[a-z][a-z0-9+.-]*:$/.test(url.protocol)) target = ' ' + url.protocol;
  } catch {}
  return `default-src 'none'; style-src 'unsafe-inline'; form-action 'self'${target}; frame-ancestors 'none'; base-uri 'none'`;
}
