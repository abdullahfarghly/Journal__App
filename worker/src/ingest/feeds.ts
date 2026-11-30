// A small, strict reader for RSS 2.0 and Atom. It never expands custom XML entities
// (no DOCTYPE tricks) and reads only the few fields we need.
import { decodeEntities, htmlToText } from './text.ts';

export interface FeedItem {
  link: string;
  title: string;
  description: string;
  published?: string;
  publishedField?: string;
  updated?: string;
}

const block = (xml: string, tag: string) =>
  [...xml.matchAll(new RegExp(`<(?:[\\w-]+:)?${tag}\\b[^>]*>([\\s\\S]*?)</(?:[\\w-]+:)?${tag}\\s*>`, 'gi'))].map(m => m[1] ?? '');

function field(xml: string, ...tags: string[]): { value: string; tag: string } | null {
  for (const tag of tags) {
    const re = new RegExp(`<${tag.replace(':', '\\:')}\\b[^>]*>([\\s\\S]*?)</${tag.replace(':', '\\:')}\\s*>`, 'i');
    const m = re.exec(xml);
    if (m) {
      const inner = m[1]!.trim();
      const cdata = /^<!\[CDATA\[([\s\S]*)\]\]>$/.exec(inner);
      return { value: cdata ? cdata[1]! : decodeEntities(inner), tag };
    }
  }
  return null;
}

function atomLink(entry: string): string {
  const links = [...entry.matchAll(/<link\b([^>]*)\/?>/gi)].map(m => m[1] ?? '');
  const attr = (attrs: string, name: string) => new RegExp(`\\b${name}\\s*=\\s*(["'])(.*?)\\1`, 'i').exec(attrs)?.[2];
  const alt = links.find(a => !attr(a, 'rel') || attr(a, 'rel') === 'alternate') ?? links[0];
  return alt ? decodeEntities(attr(alt, 'href') ?? '') : '';
}

/** Items in feed order, at most `max`. Text fields come back as plain text. */
export function parseFeed(xml: string, max: number): FeedItem[] {
  const clean = xml.replace(/<!DOCTYPE[\s\S]*?(\[[\s\S]*?\])?\s*>/i, '');
  const isAtom = /<feed\b[^>]*xmlns=["']http:\/\/www\.w3\.org\/2005\/Atom["']/i.test(clean);
  const items = block(clean, isAtom ? 'entry' : 'item').slice(0, max);
  return items.map(item => {
    const published = isAtom ? field(item, 'published', 'updated') : field(item, 'pubDate', 'dc:date');
    const updated = isAtom ? field(item, 'updated') : field(item, 'atom:updated');
    const description = field(item, 'summary', 'description', 'content');
    return {
      link: isAtom ? atomLink(item) : (field(item, 'link')?.value.trim() ?? ''),
      title: htmlToText(field(item, 'title')?.value ?? ''),
      description: htmlToText(description?.value ?? ''),
      ...(published ? { published: published.value.trim(), publishedField: `${isAtom ? 'atom' : 'rss'}:${published.tag}` } : {}),
      ...(updated ? { updated: updated.value.trim() } : {}),
    };
  });
}
