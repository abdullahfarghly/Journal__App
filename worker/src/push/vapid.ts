// VAPID (RFC 8292): the server proves to the push service who is sending, with an ES256 JWT.
import { b64url, fromB64url, utf8 } from './b64.ts';
import { importEcPrivate } from './crypto.ts';

export interface VapidKeys {
  /** Public key, 65 bytes uncompressed, base64url. Also given to the browser as applicationServerKey. */
  publicKey: string;
  /** Private scalar d, 32 bytes, base64url. A server secret: never in the repo, never in logs. */
  privateKey: string;
  /** Contact for the push service: mailto: or https: URL. */
  subject: string;
}

export function checkVapid(keys: Partial<VapidKeys>): keys is VapidKeys {
  try {
    return (
      fromB64url(keys.publicKey ?? '').length === 65 &&
      fromB64url(keys.privateKey ?? '').length === 32 &&
      /^(mailto:[^\s@]+@[^\s@]+|https:\/\/\S+)$/.test(keys.subject ?? '')
    );
  } catch {
    return false;
  }
}

/** The Authorization header for one push service origin. Valid 12 hours (the limit is 24). */
export async function vapidHeader(endpoint: string, keys: VapidKeys, now: Date): Promise<string> {
  const aud = new URL(endpoint).origin;
  const head = b64url(utf8(JSON.stringify({ typ: 'JWT', alg: 'ES256' })));
  const claims = b64url(utf8(JSON.stringify({ aud, exp: Math.floor(now.getTime() / 1000) + 12 * 3600, sub: keys.subject })));
  const key = await importEcPrivate(keys.privateKey, keys.publicKey, 'sign');
  // Web Crypto returns the raw r||s signature that JWT ES256 expects.
  const sig = await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, key, utf8(`${head}.${claims}`));
  return `vapid t=${head}.${claims}.${b64url(sig)}, k=${keys.publicKey}`;
}

/** A new key pair, for `npm run push:keys`. */
export async function generateVapidKeys(): Promise<{ publicKey: string; privateKey: string }> {
  const pair = (await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify'])) as CryptoKeyPair;
  const jwk = (await crypto.subtle.exportKey('jwk', pair.privateKey)) as JsonWebKey;
  return { publicKey: b64url((await crypto.subtle.exportKey('raw', pair.publicKey)) as ArrayBuffer), privateKey: jwk.d! };
}
