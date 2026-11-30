// One Web Push request. The endpoint was checked when it was saved, and is checked again here.
import type { FetchLike } from '../ingest/safe-fetch.ts';
import { encryptPayload, type PushKeys } from './crypto.ts';
import { vapidHeader, type VapidKeys } from './vapid.ts';

/** The browser push services we deliver to. Anything else is refused (it would be a request to an address we do not know). */
const PUSH_HOSTS = [/^fcm\.googleapis\.com$/, /^updates\.push\.services\.mozilla\.com$/, /^web\.push\.apple\.com$/, /^[a-z0-9.-]+\.push\.apple\.com$/, /^[a-z0-9-]+\.notify\.windows\.com$/];

export function checkEndpoint(endpoint: unknown): string | null {
  if (typeof endpoint !== 'string' || endpoint.length > 1024) return 'endpoint missing or too long';
  let u: URL;
  try {
    u = new URL(endpoint);
  } catch {
    return 'endpoint is not a URL';
  }
  if (u.protocol !== 'https:' || u.port || u.username || u.password) return 'endpoint must be plain https';
  if (!PUSH_HOSTS.some(re => re.test(u.hostname))) return 'endpoint is not a known push service';
  return null;
}

export interface PushMessage {
  /** JSON text the service worker reads. */
  payload: string;
  /** Seconds the push service may hold it while the phone is offline. */
  ttl: number;
  /** Same topic = the push service replaces an undelivered older copy (base64url, up to 32 chars). */
  topic: string;
}

export interface SendResult {
  status: number;
  /** Seconds, from Retry-After, when the service asked us to slow down. */
  retryAfter?: number;
}

export async function sendPush(fetch: FetchLike, sub: PushKeys & { endpoint: string }, msg: PushMessage, vapid: VapidKeys, now: Date): Promise<SendResult> {
  const problem = checkEndpoint(sub.endpoint);
  if (problem) throw new Error(problem);
  const body = await encryptPayload(sub, msg.payload);
  const res = await fetch(sub.endpoint, {
    method: 'POST',
    // Workers support only follow/manual: with manual, a redirect comes back as 3xx and counts as a failure.
    redirect: 'manual',
    headers: {
      authorization: await vapidHeader(sub.endpoint, vapid, now),
      'content-encoding': 'aes128gcm',
      'content-type': 'application/octet-stream',
      ttl: String(msg.ttl),
      urgency: 'normal',
      topic: msg.topic,
    },
    body,
  } as RequestInit);
  const ra = Number(res.headers.get('retry-after'));
  return { status: res.status, ...(Number.isFinite(ra) && ra > 0 ? { retryAfter: Math.min(ra, 3600) } : {}) };
}
