// Web Push message encryption (RFC 8291, aes128gcm from RFC 8188), on Web Crypto only: no library.
// The same code runs in the Worker and in Node tests.
import { b64url, concat, fromB64url, utf8, type Bytes } from './b64.ts';

export interface PushKeys {
  /** The browser's public key (subscription.keys.p256dh), 65 bytes uncompressed, base64url. */
  p256dh: string;
  /** The browser's auth secret (subscription.keys.auth), 16 bytes, base64url. */
  auth: string;
}

/** For tests only: fixed sender keys and salt reproduce the RFC 8291 example exactly. */
export interface EncryptFixed {
  senderPrivate: string;
  senderPublic: string;
  salt: string;
}

const RECORD_SIZE = 4096;
/** Push services accept 4096 bytes of body; header (86) + tag (16) + delimiter leave this much text. */
export const MAX_PAYLOAD = RECORD_SIZE - 86 - 16 - 1;

async function hmac(key: Bytes, data: Bytes): Promise<Bytes> {
  const k = await crypto.subtle.importKey('raw', key, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return new Uint8Array(await crypto.subtle.sign('HMAC', k, data));
}

/** P-256 private key from raw d plus its public point. */
export async function importEcPrivate(d: string, publicKey: string, usage: 'deriveBits' | 'sign'): Promise<CryptoKey> {
  const pub = fromB64url(publicKey);
  if (pub.length !== 65 || pub[0] !== 4) throw new Error('public key must be 65 bytes uncompressed');
  const jwk = { kty: 'EC', crv: 'P-256', d, x: b64url(pub.slice(1, 33)), y: b64url(pub.slice(33, 65)), ext: true };
  const algo = usage === 'sign' ? { name: 'ECDSA', namedCurve: 'P-256' } : { name: 'ECDH', namedCurve: 'P-256' };
  return crypto.subtle.importKey('jwk', jwk, algo, false, [usage === 'sign' ? 'sign' : 'deriveBits']);
}

export async function encryptPayload(keys: PushKeys, plaintext: string, fixed?: EncryptFixed): Promise<Bytes> {
  const uaPublic = fromB64url(keys.p256dh);
  const authSecret = fromB64url(keys.auth);
  if (uaPublic.length !== 65 || uaPublic[0] !== 4) throw new Error('p256dh must be a 65-byte P-256 point');
  if (authSecret.length !== 16) throw new Error('auth must be 16 bytes');
  const body = utf8(plaintext);
  if (body.length > MAX_PAYLOAD) throw new Error('payload too long');

  let senderPrivate: CryptoKey;
  let asPublic: Bytes;
  if (fixed) {
    senderPrivate = await importEcPrivate(fixed.senderPrivate, fixed.senderPublic, 'deriveBits');
    asPublic = fromB64url(fixed.senderPublic);
  } else {
    const pair = (await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits'])) as CryptoKeyPair;
    senderPrivate = pair.privateKey;
    asPublic = new Uint8Array((await crypto.subtle.exportKey('raw', pair.publicKey)) as ArrayBuffer);
  }
  const salt = fixed ? fromB64url(fixed.salt) : crypto.getRandomValues(new Uint8Array(16));

  const uaKey = await crypto.subtle.importKey('raw', uaPublic, { name: 'ECDH', namedCurve: 'P-256' }, false, []);
  // Standard Web Crypto field name; Cloudflare's type file spells it $public, the runtime takes `public`.
  const ecdhSecret = new Uint8Array(await crypto.subtle.deriveBits({ name: 'ECDH', public: uaKey } as unknown as Parameters<typeof crypto.subtle.deriveBits>[0], senderPrivate, 256));

  // RFC 8291 section 3.4
  const prkKey = await hmac(authSecret, ecdhSecret);
  const keyInfo = concat(utf8('WebPush: info'), new Uint8Array([0]), uaPublic, asPublic);
  const ikm = await hmac(prkKey, concat(keyInfo, new Uint8Array([1])));
  const prk = await hmac(salt, ikm);
  const cek = (await hmac(prk, concat(utf8('Content-Encoding: aes128gcm'), new Uint8Array([0, 1])))).slice(0, 16);
  const nonce = (await hmac(prk, concat(utf8('Content-Encoding: nonce'), new Uint8Array([0, 1])))).slice(0, 12);

  const key = await crypto.subtle.importKey('raw', cek, 'AES-GCM', false, ['encrypt']);
  // One record: the text, then the 0x02 "last record" delimiter.
  const sealed = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv: nonce, tagLength: 128 }, key, concat(body, new Uint8Array([2]))));

  const header = new Uint8Array(16 + 4 + 1 + asPublic.length);
  header.set(salt, 0);
  new DataView(header.buffer).setUint32(16, RECORD_SIZE);
  header[20] = asPublic.length;
  header.set(asPublic, 21);
  return concat(header, sealed);
}
