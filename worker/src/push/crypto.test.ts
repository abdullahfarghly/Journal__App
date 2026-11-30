import { test } from 'node:test';
import assert from 'node:assert/strict';
import { b64url, fromB64url } from './b64.ts';
import { encryptPayload } from './crypto.ts';
import { checkVapid, generateVapidKeys, vapidHeader } from './vapid.ts';

// RFC 8291 Appendix A (line breaks removed).
const RFC = {
  plaintext: 'V2hlbiBJIGdyb3cgdXAsIEkgd2FudCB0byBiZSBhIHdhdGVybWVsb24',
  asPublic: 'BP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A8',
  asPrivate: 'yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw',
  uaPublic: 'BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4',
  salt: 'DGv6ra1nlYgDCS1FRnbzlw',
  auth: 'BTBZMqHH6r4Tts7J_aSIgg',
  ciphertext: '8pfeW0KbunFT06SuDKoJH9Ql87S1QUrdirN6GcG7sFz1y1sqLgVi1VhjVkHsUoEsbI_0LpXMuGvnzQ',
  headerStart: 'DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27ml',
};

test('encryption reproduces the RFC 8291 example byte for byte', async () => {
  const text = new TextDecoder().decode(fromB64url(RFC.plaintext));
  assert.equal(text, 'When I grow up, I want to be a watermelon');
  const out = await encryptPayload({ p256dh: RFC.uaPublic, auth: RFC.auth }, text, { senderPrivate: RFC.asPrivate, senderPublic: RFC.asPublic, salt: RFC.salt });
  assert.equal(out.length, 86 + 58);
  assert.ok(b64url(out.slice(0, 86)).startsWith(RFC.headerStart));
  assert.equal(b64url(out.slice(86)), RFC.ciphertext);
});

test('every message uses fresh sender keys and salt', async () => {
  const keys = { p256dh: RFC.uaPublic, auth: RFC.auth };
  const a = await encryptPayload(keys, 'نفس النص');
  const b = await encryptPayload(keys, 'نفس النص');
  assert.notEqual(b64url(a.slice(0, 16)), b64url(b.slice(0, 16)));
  assert.notEqual(b64url(a.slice(21, 86)), b64url(b.slice(21, 86)));
  await assert.rejects(encryptPayload({ p256dh: 'AAAA', auth: RFC.auth }, 'x'), /p256dh/);
  await assert.rejects(encryptPayload(keys, 'x'.repeat(5000)), /too long/);
});

test('VAPID header: ES256 token for the push service origin that verifies with the public key', async () => {
  const pair = await generateVapidKeys();
  const keys = { ...pair, subject: 'mailto:owner@example.com' };
  assert.ok(checkVapid(keys));
  assert.ok(!checkVapid({ ...keys, subject: 'owner' }));
  const now = new Date('2026-12-01T08:00:00Z');
  const header = await vapidHeader('https://fcm.googleapis.com/fcm/send/abc', keys, now);
  const m = header.match(/^vapid t=([^.]+)\.([^.]+)\.([^,]+), k=(.+)$/)!;
  assert.ok(m);
  assert.equal(m[4], pair.publicKey);
  const claims = JSON.parse(new TextDecoder().decode(fromB64url(m[2]!)));
  assert.deepEqual(claims, { aud: 'https://fcm.googleapis.com', exp: now.getTime() / 1000 + 43200, sub: 'mailto:owner@example.com' });
  const pub = await crypto.subtle.importKey('raw', fromB64url(pair.publicKey), { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify']);
  const ok = await crypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, pub, fromB64url(m[3]!), new TextEncoder().encode(`${m[1]}.${m[2]}`));
  assert.ok(ok);
});
