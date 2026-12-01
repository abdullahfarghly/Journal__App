// Adapters turn one source's answer into candidate articles. They only read; the pipeline decides what to keep.
import { parseFeed } from './feeds.ts';
import type { SourceConfig } from './registry.ts';
import type { Fetched } from './safe-fetch.ts';
import { canonicalUrl } from './url.ts';
import { orgSlugs, topicForOrgs } from './govuk-topics.ts';
import { clip, htmlToText, parseSourceDate, type ParsedDate } from './text.ts';

export interface Candidate {
  url: string;
  title: string;
  description: string;
  published: ParsedDate | null;
  publishedField: string | null;
  updated: string | null;
  /** Full article text, plain. Only filled when the source allows processing. */
  body?: string;
  language?: string;
  /** A topic the source itself points to (e.g. GOV.UK's publishing organisation). Checked against the taxonomy. */
  topicId?: string;
}

export interface AdapterContext {
  source: SourceConfig;
  now: Date;
  maxItems: number;
  get(url: string, accept?: string): Promise<Fetched>;
}

export interface Listing {
  candidates: Candidate[];
  rejected: number;
}

export interface SourceAdapter {
  list(ctx: AdapterContext): Promise<Listing>;
  /** Optional second request for the full text of one article. */
  enrich?(ctx: AdapterContext, c: Candidate): Promise<Candidate>;
}

const MAX_TITLE = 300;
const MAX_DESCRIPTION = 1200;
export const MAX_BODY = 20_000;

function candidate(ctx: AdapterContext, raw: { link: string; title: string; description: string; published?: string; publishedField?: string; updated?: string; topicId?: string }): Candidate | null {
  const url = canonicalUrl(raw.link, ctx.source.allowedHosts);
  const title = clip(raw.title.trim(), MAX_TITLE);
  if (!url || !title) return null;
  const published = parseSourceDate(raw.published, ctx.now);
  return {
    url,
    title,
    description: clip(raw.description.trim(), MAX_DESCRIPTION),
    published,
    publishedField: published ? (raw.publishedField ?? null) : null,
    updated: parseSourceDate(raw.updated, ctx.now)?.iso ?? null,
    ...(raw.topicId ? { topicId: raw.topicId } : {}),
  };
}

function collect(ctx: AdapterContext, raws: Parameters<typeof candidate>[1][]): Listing {
  const seen = new Set<string>();
  const out: Candidate[] = [];
  let rejected = 0;
  for (const raw of raws.slice(0, ctx.maxItems)) {
    const c = candidate(ctx, raw);
    if (!c) rejected++;
    else if (!seen.has(c.url)) {
      seen.add(c.url);
      out.push(c);
    }
  }
  return { candidates: out, rejected };
}

export const rssAdapter: SourceAdapter = {
  async list(ctx) {
    const res = await ctx.get(ctx.source.feedUrl!);
    return collect(ctx, parseFeed(res.body, ctx.maxItems));
  },
};

type Obj = Record<string, unknown>;
const str = (o: Obj, k: string) => (typeof o[k] === 'string' ? (o[k] as string) : '');

/** GOV.UK: the Search API lists news stories, the Content API gives one story's full text and dates. */
export const govukAdapter: SourceAdapter = {
  async list(ctx) {
    const res = await ctx.get(ctx.source.feedUrl!, 'application/json');
    let data: unknown;
    try {
      data = JSON.parse(res.body);
    } catch {
      throw new Error('GOV.UK search did not return JSON');
    }
    const results = (data as Obj)?.results;
    if (!Array.isArray(results)) throw new Error('GOV.UK search answer has no results list');
    return collect(
      ctx,
      results.map(r => {
        const o = (r ?? {}) as Obj;
        const link = str(o, 'link');
        return {
          link: link.startsWith('/') && !link.startsWith('//') ? `https://www.gov.uk${link}` : '',
          title: htmlToText(str(o, 'title')),
          description: htmlToText(str(o, 'description')),
          published: str(o, 'public_timestamp'),
          publishedField: 'govuk:public_timestamp',
          topicId: topicForOrgs(orgSlugs(o.organisations)),
        };
      }),
    );
  },
  async enrich(ctx, c) {
    const path = new URL(c.url).pathname;
    const res = await ctx.get(`https://www.gov.uk/api/content${path}`, 'application/json');
    const o = JSON.parse(res.body) as Obj;
    if (str(o, 'base_path') !== path) throw new Error('GOV.UK content answer is for a different page');
    const details = (o.details ?? {}) as Obj;
    const first = parseSourceDate(str(o, 'first_published_at'), ctx.now);
    return {
      ...c,
      title: clip(htmlToText(str(o, 'title')) || c.title, MAX_TITLE),
      description: clip(htmlToText(str(o, 'description')) || c.description, MAX_DESCRIPTION),
      ...(first ? { published: first, publishedField: 'govuk:first_published_at' } : {}),
      updated: parseSourceDate(str(o, 'public_updated_at'), ctx.now)?.iso ?? c.updated,
      body: clip(htmlToText(str(details, 'body')), MAX_BODY),
      language: str(o, 'locale') || 'en',
    };
  },
};

export const ADAPTERS: Record<SourceConfig['adapter'], SourceAdapter> = { rss: rssAdapter, govuk: govukAdapter };
