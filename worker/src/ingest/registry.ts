// The list of sources. A person decides each permission after reading the source's terms;
// code and models never grant rights. Anything unreviewed stays switched off.
import { TOPIC_IDS } from '../../../shared/taxonomy.ts';

export type Adapter = 'rss' | 'govuk';
export type ImageRights = 'allowed' | 'unknown' | 'denied';

export interface SourceConfig {
  id: string;
  name: string;
  /** Name shown to the reader under each story. */
  publisherAr: string;
  adapter: Adapter;
  feedUrl: string | null;
  /** Exact host names for the feed, its articles and any redirects. No wildcards. */
  allowedHosts: string[];
  /** May the fetcher contact this source at all? */
  activeForFetch: boolean;
  /** May we read and keep the article text to summarise it? */
  allowedToProcess: boolean;
  /** May we publish our own short summary of it? */
  allowedToPublishSummary: boolean;
  imageRights: ImageRights;
  /** Days we may keep the source text for summarising. 0 = never stored. */
  rawTextDays: number;
  defaultTopicId: string;
  region: 'eg' | 'me' | 'world';
  attribution: string | null;
  licenseUrl: string | null;
  policyUrl: string | null;
  /** YYYY-MM-DD of the last human review of the terms. Required before fetching. */
  reviewedAt: string | null;
  reviewNote: string;
}

export const REGISTRY: readonly SourceConfig[] = [
  {
    id: 'govuk-news',
    name: 'GOV.UK news stories',
    publisherAr: 'GOV.UK',
    adapter: 'govuk',
    feedUrl:
      'https://www.gov.uk/api/search.json?filter_content_store_document_type=news_story&order=-public_timestamp&count=20&fields=title,description,link,public_timestamp,organisations',
    allowedHosts: ['www.gov.uk'],
    activeForFetch: true,
    allowedToProcess: true,
    allowedToPublishSummary: true,
    imageRights: 'unknown',
    rawTextDays: 2,
    defaultTopicId: 'world-politics',
    region: 'world',
    attribution: 'Contains public sector information licensed under the Open Government Licence v3.0.',
    licenseUrl: 'https://www.nationalarchives.gov.uk/doc/open-government-licence/version/3/',
    policyUrl: 'https://www.gov.uk/help/terms-conditions',
    reviewedAt: '2026-11-30',
    reviewNote:
      'First review from the published OGL v3 terms: text may be reused and adapted with attribution. ' +
      'OGL excludes logos, photos, third-party material and personal data, so images stay off. ' +
      'The owner confirms this before any public launch.',
  },
  {
    id: 'nasa-news',
    name: 'NASA news releases',
    publisherAr: 'ناسا',
    adapter: 'rss',
    feedUrl: 'https://www.nasa.gov/news-release/feed/',
    // Item links point to science.nasa.gov (feed read on 2026-12-01).
    allowedHosts: ['www.nasa.gov', 'science.nasa.gov'],
    activeForFetch: false,
    allowedToProcess: false,
    allowedToPublishSummary: false,
    imageRights: 'unknown',
    rawTextDays: 0,
    defaultTopicId: 'space-science',
    region: 'world',
    attribution: null,
    licenseUrl: null,
    policyUrl: 'https://www.nasa.gov/nasa-brand-center/images-and-media/',
    reviewedAt: null,
    reviewNote:
      'Off. 2026-12-01: the media guidelines (updated 2026-10-27) say information in AI/LLM products may not be ' +
      'attributed directly to NASA ("according to NASA" is prohibited). Our AI summaries show the publisher, so this ' +
      'conflicts. The owner decides; do not turn on without that.',
  },
  {
    id: 'egypt-presidency',
    name: 'Egyptian Presidency',
    publisherAr: 'رئاسة الجمهورية',
    adapter: 'rss',
    feedUrl: null,
    allowedHosts: ['www.presidency.eg'],
    activeForFetch: false,
    allowedToProcess: false,
    allowedToPublishSummary: false,
    imageRights: 'unknown',
    rawTextDays: 0,
    defaultTopicId: 'egypt-politics',
    region: 'eg',
    attribution: null,
    licenseUrl: null,
    policyUrl: null,
    reviewedAt: null,
    reviewNote: 'Off until we find an official feed and a person reads the site terms on reuse.',
  },
];

const SLUG = /^[a-z0-9-]{1,64}$/;
const HOST = /^[a-z0-9-]+(\.[a-z0-9-]+)+$/;
const httpsOn = (url: string | null, hosts: string[]) => {
  try {
    const u = new URL(url ?? '');
    return u.protocol === 'https:' && hosts.includes(u.hostname);
  } catch {
    return false;
  }
};
const isHttps = (url: string | null) => {
  try {
    return new URL(url ?? '').protocol === 'https:';
  } catch {
    return false;
  }
};

/** Every reason this source may not be used as configured. Empty means valid. */
export function validateSource(s: SourceConfig): string[] {
  const p: string[] = [];
  if (!SLUG.test(s.id)) p.push('id must be a short slug');
  if (!s.name.trim() || !s.publisherAr.trim()) p.push('name and publisherAr are required');
  if (!['rss', 'govuk'].includes(s.adapter)) p.push('unknown adapter');
  if (!s.allowedHosts.length || !s.allowedHosts.every(h => HOST.test(h))) p.push('allowedHosts must be exact lowercase host names');
  if (s.feedUrl !== null && !httpsOn(s.feedUrl, s.allowedHosts)) p.push('feedUrl must be https on an allowed host');
  if (s.allowedToPublishSummary && !s.allowedToProcess) p.push('publishing a summary needs permission to process the text');
  if (!Number.isInteger(s.rawTextDays) || s.rawTextDays < 0 || s.rawTextDays > 7) p.push('rawTextDays must be 0 to 7');
  if (s.rawTextDays > 0 && !s.allowedToProcess) p.push('storing text needs permission to process it');
  if (!['allowed', 'unknown', 'denied'].includes(s.imageRights)) p.push('unknown imageRights');
  if (!TOPIC_IDS.has(s.defaultTopicId)) p.push('defaultTopicId is not in the taxonomy');
  if (!['eg', 'me', 'world'].includes(s.region)) p.push('unknown region');
  if (s.activeForFetch) {
    if (!s.feedUrl) p.push('an active source needs a feedUrl');
    if (!s.reviewedAt || !/^\d{4}-\d{2}-\d{2}$/.test(s.reviewedAt)) p.push('an active source needs a review date');
    if (!isHttps(s.policyUrl)) p.push('an active source needs its terms link');
  }
  if (s.allowedToPublishSummary && (!s.attribution || !isHttps(s.licenseUrl))) p.push('publishing needs an attribution and licence link');
  return p;
}
