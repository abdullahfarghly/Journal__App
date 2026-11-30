// The browser side of the 10 o'clock notification. Permission is asked only after the reader presses the button.
// This browser keeps its subscription id and a random manage key; only it can change or stop its notification.

const KEY = 'mj-push-v1';

export interface Stored {
  id: string;
  manageKey: string;
  endpoint: string;
  time: string;
}

export type Support = 'ok' | 'ios-install' | 'unsupported' | 'denied';

/** Half hours from when the edition is ready (09:30) to noon. */
export const TIMES = ['09:30', '10:00', '10:30', '11:00', '11:30', '12:00'];
export const DEFAULT_TIME = '10:00';

export function isIos(nav: Navigator = navigator): boolean {
  return /iPhone|iPad|iPod/.test(nav.userAgent) || (/Macintosh/.test(nav.userAgent) && nav.maxTouchPoints > 1);
}

export function isInstalled(): boolean {
  return matchMedia('(display-mode: standalone)').matches || (navigator as Navigator & { standalone?: boolean }).standalone === true;
}

export function support(): Support {
  // iPhone and iPad (iOS 16.4+) allow web notifications only from an app added to the home screen.
  if (isIos() && !isInstalled()) return 'ios-install';
  if (!('serviceWorker' in navigator) || !('PushManager' in window) || !('Notification' in window)) return 'unsupported';
  if (Notification.permission === 'denied') return 'denied';
  return 'ok';
}

export function readStored(): Stored | null {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? 'null');
    return v && typeof v.id === 'string' && typeof v.manageKey === 'string' && typeof v.endpoint === 'string' && typeof v.time === 'string' ? v : null;
  } catch {
    return null;
  }
}

function store(v: Stored | null) {
  try {
    if (v) localStorage.setItem(KEY, JSON.stringify(v));
    else localStorage.removeItem(KEY);
  } catch {
    // Private mode: the subscription still works today, the device just cannot manage it later.
  }
}

/** The server's public key, or null when notifications are not set up there yet. */
export async function serverKey(): Promise<string | null> {
  try {
    const res = await fetch('/api/push/config', { headers: { accept: 'application/json' } });
    if (!res.ok) return null;
    const body = await res.json();
    return typeof body.publicKey === 'string' ? body.publicKey : null;
  } catch {
    return null;
  }
}

async function registration(): Promise<ServiceWorkerRegistration> {
  const reg = await Promise.race([
    navigator.serviceWorker.ready,
    new Promise<null>(r => setTimeout(() => r(null), 4000)),
  ]);
  if (!reg) throw new PushProblem('الإشعارات محتاجة نسخة التطبيق المبنية (npm start). جرّب تاني بعد ما الصفحة تحمّل كويس.');
  return reg;
}

export class PushProblem extends Error {}

const fromB64url = (s: string) => {
  const b = atob(s.replaceAll('-', '+').replaceAll('_', '/') + '='.repeat((4 - (s.length % 4)) % 4));
  return Uint8Array.from(b, c => c.charCodeAt(0));
};

const subscriptionBody = (sub: PushSubscription) => {
  const json = sub.toJSON();
  return { endpoint: sub.endpoint, keys: { p256dh: json.keys?.p256dh, auth: json.keys?.auth } };
};

/** Must be called straight from the button press: Safari asks for permission only inside the tap. */
export async function turnOn(publicKey: string, time: string): Promise<Stored> {
  const permission = await Notification.requestPermission();
  if (permission !== 'granted') throw new PushProblem(permission === 'denied' ? 'denied' : 'dismissed');
  const reg = await registration();
  const sub =
    (await reg.pushManager.getSubscription()) ??
    (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: fromB64url(publicKey) }));
  const res = await fetch('/api/push/subscriptions', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ ...subscriptionBody(sub), timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || 'Africa/Cairo', time }),
  });
  if (!res.ok) {
    await sub.unsubscribe().catch(() => {});
    throw new PushProblem('السيرفر ماقدرش يسجّل الإشعار دلوقتي. جرّب كمان شوية.');
  }
  const body = await res.json();
  const saved = { id: body.id, manageKey: body.manageKey, endpoint: sub.endpoint, time: body.time };
  store(saved);
  return saved;
}

export async function changeTime(saved: Stored, time: string): Promise<Stored> {
  const res = await manage(saved, 'PATCH', { time });
  if (!res.ok) throw new PushProblem('ماقدرناش نغيّر المعاد. جرّب تاني.');
  const next = { ...saved, time };
  store(next);
  return next;
}

export async function turnOff(saved: Stored): Promise<void> {
  const reg = await navigator.serviceWorker.getRegistration();
  await (await reg?.pushManager.getSubscription())?.unsubscribe().catch(() => false);
  const res = await manage(saved, 'DELETE').catch(() => null);
  // 403/404: the server already forgot it. Either way this browser is no longer subscribed.
  if (res && !res.ok && res.status !== 403 && res.status !== 404) throw new PushProblem('الإشعارات وقفت على جهازك، بس السيرفر ماردّش. هنحاول تاني لما تفتح الجورنال.');
  store(null);
}

/** On each open: if the browser renewed or dropped its subscription, tell the server. */
export async function sync(): Promise<Stored | null> {
  const saved = readStored();
  if (!saved || !('serviceWorker' in navigator)) return saved;
  const reg = await navigator.serviceWorker.getRegistration();
  if (!reg) return saved;
  const sub = await reg.pushManager.getSubscription();
  if (!sub || Notification.permission !== 'granted') {
    await manage(saved, 'DELETE').catch(() => null);
    store(null);
    return null;
  }
  if (sub.endpoint !== saved.endpoint) {
    const res = await manage(saved, 'PATCH', subscriptionBody(sub)).catch(() => null);
    if (res?.ok) store({ ...saved, endpoint: sub.endpoint });
  }
  return readStored();
}

function manage(saved: Stored, method: 'PATCH' | 'DELETE', body?: unknown) {
  return fetch(`/api/push/subscriptions/${encodeURIComponent(saved.id)}`, {
    method,
    headers: { authorization: `Bearer ${saved.manageKey}`, ...(body ? { 'content-type': 'application/json' } : {}) },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
}
