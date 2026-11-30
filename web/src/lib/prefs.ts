// Reader choices, kept on the device only. The server never sees them.

export const TEMPLATES = ['stream', 'files', 'focus', 'radio', 'atlas'] as const;
export type TemplateId = (typeof TEMPLATES)[number];
/** Templates that are built and can be picked today. Radio and atlas arrive in stage 2b. */
export const READY_TEMPLATES: readonly TemplateId[] = ['stream', 'files', 'focus'];

export const MINUTES = [10, 20, 30] as const;
export type Minutes = (typeof MINUTES)[number];

export interface Prefs {
  version: 1;
  template: TemplateId;
  /** Topic ids the reader picked. null = every topic in the edition. */
  topics: string[] | null;
  minutes: Minutes;
}

export const PREFS_KEY = 'mj-prefs-v1';
/** Key the approved reference page used on the same address; read once to carry choices over. */
export const LEGACY_KEY = 'morning-paper-edition-v3';

export const DEFAULT_PREFS: Prefs = { version: 1, template: 'stream', topics: null, minutes: 20 };

export interface KeyValueStore {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

const isTopicList = (v: unknown): v is string[] =>
  Array.isArray(v) && v.length <= 200 && v.every(t => typeof t === 'string' && /^[a-z0-9-]{1,64}$/.test(t));

/** Accepts only known values; anything else falls back to the default for that field. */
export function sanitizePrefs(raw: unknown): Prefs {
  const o = (typeof raw === 'object' && raw !== null ? raw : {}) as Record<string, unknown>;
  const template = (READY_TEMPLATES as readonly unknown[]).includes(o.template)
    ? (o.template as TemplateId)
    : DEFAULT_PREFS.template;
  const minutes = (MINUTES as readonly unknown[]).includes(o.minutes) ? (o.minutes as Minutes) : DEFAULT_PREFS.minutes;
  const topics = isTopicList(o.topics) && o.topics.length ? [...new Set(o.topics)] : null;
  return { version: 1, template, topics, minutes };
}

function readJson(store: KeyValueStore, key: string): unknown {
  try {
    const text = store.getItem(key);
    return text ? JSON.parse(text) : null;
  } catch {
    return null;
  }
}

/** Old shape: { selected | ids | topics: string[], view: 'stream'|'files'|'focus'|'sheet', layout }. */
export function fromLegacy(raw: unknown): Prefs | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const o = raw as Record<string, unknown>;
  const ids = o.selected ?? o.ids ?? o.topics;
  const view = o.view === 'sheet' ? 'files' : o.view;
  return sanitizePrefs({ template: view, topics: ids, minutes: DEFAULT_PREFS.minutes });
}

/** Returns saved prefs, or null on a first visit (so the reader sees the welcome screen). */
export function loadPrefs(store: KeyValueStore | null): Prefs | null {
  if (!store) return null;
  const saved = readJson(store, PREFS_KEY);
  if (saved) return sanitizePrefs(saved);
  const legacy = fromLegacy(readJson(store, LEGACY_KEY));
  if (legacy) savePrefs(store, legacy);
  return legacy;
}

export function savePrefs(store: KeyValueStore | null, prefs: Prefs): void {
  try {
    store?.setItem(PREFS_KEY, JSON.stringify(sanitizePrefs(prefs)));
  } catch {
    // Private mode or full storage: the reader still works, choices just are not remembered.
  }
}

/** localStorage when the browser allows it. */
export function browserStore(): KeyValueStore | null {
  try {
    const s = globalThis.localStorage;
    s.getItem(PREFS_KEY);
    return s;
  } catch {
    return null;
  }
}
