function bytes(s: string) {
  return Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
}
export async function encrypt(value: string, secret: string): Promise<string> {
  const raw = bytes(secret);
  if (raw.length !== 32) throw new Error('TOKEN_ENC_KEY must be a base64 32-byte key.');
  const key = await crypto.subtle.importKey('raw', raw, 'AES-GCM', false, ['encrypt']);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ciphertext = new Uint8Array(
    await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, new TextEncoder().encode(value)),
  );
  return btoa(String.fromCharCode(...iv, ...ciphertext));
}
export async function decrypt(value: string, secret: string): Promise<string> {
  const all = bytes(value),
    key = await crypto.subtle.importKey('raw', bytes(secret), 'AES-GCM', false, ['decrypt']);
  return new TextDecoder().decode(
    await crypto.subtle.decrypt({ name: 'AES-GCM', iv: all.slice(0, 12) }, key, all.slice(12)),
  );
}
export async function equalSecret(a: string, b: string): Promise<boolean> {
  const [x, y] = await Promise.all([
    crypto.subtle.digest('SHA-256', new TextEncoder().encode(a)),
    crypto.subtle.digest('SHA-256', new TextEncoder().encode(b)),
  ]);
  let mismatch = 0;
  const aa = new Uint8Array(x),
    bb = new Uint8Array(y);
  for (let i = 0; i < aa.length; i++) mismatch |= aa[i]! ^ bb[i]!;
  return mismatch === 0;
}
