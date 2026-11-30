// Every outside request goes through here: https only, allowed hosts only (also after redirects),
// a time limit and a size limit. A source can never make us fetch somewhere else.
import { isAllowedHost } from './url.ts';

export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

export interface FetchLimits {
  timeoutMs: number;
  maxBytes: number;
  maxRedirects: number;
}

export const DEFAULT_LIMITS: FetchLimits = { timeoutMs: 10_000, maxBytes: 2_000_000, maxRedirects: 3 };

export type FetchErrorCode = 'not_https' | 'host_not_allowed' | 'too_many_redirects' | 'http' | 'timeout' | 'too_large' | 'network';

export class FetchError extends Error {
  readonly code: FetchErrorCode;
  readonly status?: number;
  constructor(code: FetchErrorCode, message: string, status?: number) {
    super(message);
    this.code = code;
    if (status !== undefined) this.status = status;
  }
}

export interface Fetched {
  url: string;
  status: number;
  contentType: string;
  body: string;
}

export async function safeFetch(
  fetchImpl: FetchLike,
  start: string,
  allowedHosts: readonly string[],
  limits: FetchLimits = DEFAULT_LIMITS,
  accept = 'application/json, application/rss+xml, application/atom+xml, application/xml;q=0.9, text/xml;q=0.9',
): Promise<Fetched> {
  let url = start;
  for (let hop = 0; hop <= limits.maxRedirects; hop++) {
    const parsed = new URL(url);
    if (parsed.protocol !== 'https:') throw new FetchError('not_https', `Refused non-https address ${parsed.protocol}`);
    if (!isAllowedHost(parsed.hostname, allowedHosts)) throw new FetchError('host_not_allowed', `Host ${parsed.hostname} is not allowed for this source`);

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), limits.timeoutMs);
    try {
      let response: Response;
      try {
        response = await fetchImpl(url, {
          redirect: 'manual',
          signal: controller.signal,
          headers: { accept, 'user-agent': 'MorningJournalBot/0.1 (local development)' },
        });
      } catch (error) {
        if (controller.signal.aborted) throw new FetchError('timeout', `No answer within ${limits.timeoutMs} ms`);
        const cause = error instanceof Error && error.cause instanceof Error ? `: ${error.cause.message}` : '';
        throw new FetchError('network', `${error instanceof Error ? error.message : 'Network error'}${cause}`);
      }
      if (response.status >= 300 && response.status < 400) {
        const location = response.headers.get('location');
        if (!location) throw new FetchError('http', 'Redirect without a location', response.status);
        url = new URL(location, url).toString();
        continue;
      }
      if (!response.ok) throw new FetchError('http', `Source answered ${response.status}`, response.status);
      const declared = Number(response.headers.get('content-length') ?? '0');
      if (declared > limits.maxBytes) throw new FetchError('too_large', `Body of ${declared} bytes is over the limit`);
      const body = await readCapped(response, limits.maxBytes, controller);
      return { url, status: response.status, contentType: response.headers.get('content-type') ?? '', body };
    } finally {
      clearTimeout(timer);
    }
  }
  throw new FetchError('too_many_redirects', `More than ${limits.maxRedirects} redirects`);
}

async function readCapped(response: Response, maxBytes: number, controller: AbortController): Promise<string> {
  if (!response.body) return '';
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > maxBytes) {
        controller.abort();
        await reader.cancel().catch(() => {});
        throw new FetchError('too_large', `Body is over ${maxBytes} bytes`);
      }
      chunks.push(value);
    }
  } catch (error) {
    if (error instanceof FetchError) throw error;
    if (controller.signal.aborted) throw new FetchError('timeout', 'The source stopped answering');
    throw new FetchError('network', error instanceof Error ? error.message : 'Read error');
  }
  const all = new Uint8Array(size);
  let at = 0;
  for (const c of chunks) {
    all.set(c, at);
    at += c.byteLength;
  }
  return new TextDecoder('utf-8').decode(all);
}
