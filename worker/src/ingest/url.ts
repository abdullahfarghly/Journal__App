// One stable address per article, so the same story fetched twice is stored once.

/** Query keys that only track clicks. Everything else may change the page, so it is kept. */
const TRACKING = /^(utm_[a-z_]+|fbclid|gclid|dclid|gbraid|wbraid|msclkid|yclid|igshid|mc_cid|mc_eid|_ga|_gl|ref_src|ito|cmpid)$/i;

export function isAllowedHost(host: string, allowed: readonly string[]): boolean {
  return allowed.includes(host.toLowerCase());
}

/**
 * Returns the canonical https address, or null when the link is unsafe or not ours to fetch.
 * - http on an allowed host is upgraded to https; any other scheme is refused.
 * - Fragments, default ports and tracking parameters are dropped; meaningful parameters are kept and sorted.
 */
export function canonicalUrl(raw: string, allowedHosts: readonly string[], base?: string): string | null {
  let url: URL;
  try {
    url = new URL(raw.trim(), base);
  } catch {
    return null;
  }
  if (url.protocol === 'http:') url.protocol = 'https:';
  if (url.protocol !== 'https:' || url.username || url.password) return null;
  if (!isAllowedHost(url.hostname, allowedHosts)) return null;
  url.hash = '';
  if (url.port === '443') url.port = '';
  const kept = [...url.searchParams].filter(([k]) => !TRACKING.test(k));
  kept.sort(([a, av], [b, bv]) => (a === b ? av.localeCompare(bv) : a.localeCompare(b)));
  url.search = kept.length ? new URLSearchParams(kept).toString() : '';
  return url.toString();
}
