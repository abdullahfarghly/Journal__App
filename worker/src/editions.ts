import { isMentioned, parseEdition, type EditionDTO, type EditionStatus, type PlaceDTO, type PlaceKind, type StoryDTO } from '../../shared/edition.ts';

/** What the database gives us for one edition: a header row plus its items in order. */
export interface EditionRow {
  id: string;
  local_date: string;
  timezone: string;
  status: string;
}

export interface ItemRow {
  topic_id: string;
  topic_title: string;
  topic_position: number;
  position: number;
  is_lead: number;
  brief_id: string;
  article_id: string;
  headline: string;
  summary: string;
  canonical_url: string;
  publisher: string;
  place: string | null;
  region: string | null;
  published_at: string | null;
  image_src: string | null;
  image_alt: string | null;
  image_caption: string | null;
  image_width: number | null;
  image_height: number | null;
  image_credits_json: string | null;
  correction_at?: string | null;
  correction_note?: string | null;
}

/** One article-to-place link, joined with the place. */
export interface PlaceRow {
  article_id: string;
  place_id: string;
  name_ar: string;
  kind: string;
  lat: number;
  lon: number;
  mention: string;
  position: number;
}

function imageFrom(item: ItemRow): StoryDTO['image'] | undefined {
  if (!item.image_src || !item.image_credits_json) return undefined;
  let credits: unknown;
  try {
    credits = JSON.parse(item.image_credits_json);
  } catch {
    return undefined;
  }
  // parseEdition checks every field below before the edition leaves the server.
  return {
    src: item.image_src,
    alt: item.image_alt ?? '',
    width: item.image_width ?? 0,
    height: item.image_height ?? 0,
    credits: credits as { text: string; href: string }[],
    ...(item.image_caption ? { caption: item.image_caption } : {}),
  };
}

export interface EditionRepo {
  latestId(market: string): Promise<string | null>;
  load(id: string): Promise<{ edition: EditionRow; items: ItemRow[]; places?: PlaceRow[] } | null>;
}

/** Shapes SQL rows into the Edition contract, then validates it before it leaves the server. */
export function rowsToEdition(edition: EditionRow, items: ItemRow[], placeRows: PlaceRow[] = []): EditionDTO {
  const placesOf = new Map<string, PlaceRow[]>();
  for (const row of [...placeRows].sort((a, b) => a.position - b.position)) {
    placesOf.set(row.article_id, [...(placesOf.get(row.article_id) ?? []), row]);
  }
  const sorted = [...items].sort((a, b) => a.topic_position - b.topic_position || a.position - b.position);
  const sections: EditionDTO['sections'] = [];
  for (const item of sorted) {
    let section = sections.find(s => s.id === item.topic_id);
    if (!section) {
      section = { id: item.topic_id, title: item.topic_title, leadId: '', stories: [] };
      sections.push(section);
    }
    const storyId = item.article_id;
    if (item.is_lead) section.leadId = storyId;
    const image = imageFrom(item);
    const text = { headline: item.headline, summary: item.summary, place: item.place ?? undefined };
    // A pin is kept only if the published words still name the place (a rewrite can drop it).
    const places: PlaceDTO[] = (placesOf.get(storyId) ?? [])
      .filter(p => isMentioned(text, p.mention))
      .map(p => ({ id: p.place_id, name: p.name_ar, kind: p.kind as PlaceKind, lat: p.lat, lon: p.lon, mention: p.mention }));
    section.stories.push({
      id: storyId,
      headline: item.headline,
      summary: item.summary,
      sourceUrl: item.canonical_url,
      publisher: item.publisher,
      ...(item.place ? { place: item.place } : {}),
      ...(item.region ? { region: item.region as 'eg' | 'me' | 'world' } : {}),
      ...(item.published_at ? { publishedAt: item.published_at } : {}),
      ...(image ? { image } : {}),
      ...(places.length ? { places } : {}),
      ...(item.correction_at && item.correction_note ? { correction: { at: item.correction_at, note: item.correction_note } } : {}),
    });
  }
  for (const section of sections) if (!section.leadId) section.leadId = section.stories[0]?.id ?? '';

  const result = parseEdition({
    id: edition.id,
    date: edition.local_date,
    timezone: edition.timezone,
    status: edition.status as EditionStatus,
    sections,
  });
  if (!result.ok) throw new Error(`Edition ${edition.id} failed validation: ${result.problems.join('; ')}`);
  return result.edition;
}

/** The small part of D1 we use. Cloudflare's D1Database fits this shape. */
export interface SqlStatement {
  first<T>(): Promise<T | null>;
  all<T>(): Promise<{ results: T[] }>;
  run(): Promise<unknown>;
}

export interface SqlDb {
  prepare(sql: string): {
    bind(...values: unknown[]): SqlStatement;
  };
  /** All statements succeed together or none does (D1 batch = one transaction). */
  batch(statements: SqlStatement[]): Promise<unknown[]>;
}

/** D1 implementation. Only published editions with ok briefs are ever returned. */
export function d1EditionRepo(db: SqlDb): EditionRepo {
  return {
    async latestId(market) {
      const row = await db
        .prepare(
          `SELECT id FROM editions
           WHERE market = ?1 AND published_at IS NOT NULL AND status IN ('archive', 'complete', 'partial')
           ORDER BY local_date DESC, revision DESC LIMIT 1`,
        )
        .bind(market)
        .first<{ id: string }>();
      return row?.id ?? null;
    },
    async load(id) {
      const edition = await db
        .prepare(
          `SELECT id, local_date, timezone, status FROM editions
           WHERE id = ?1 AND published_at IS NOT NULL AND status IN ('archive', 'complete', 'partial')`,
        )
        .bind(id)
        .first<EditionRow>();
      if (!edition) return null;
      const { results } = await db
        .prepare(
          `SELECT ei.topic_id, t.title_ar AS topic_title, s.position * 1000 + t.position AS topic_position,
                  ei.position, ei.is_lead, b.id AS brief_id, a.id AS article_id, b.headline, b.summary,
                  a.canonical_url, a.publisher, a.place, a.region, a.published_at,
                  img.src AS image_src, img.alt AS image_alt, img.caption AS image_caption,
                  img.width AS image_width, img.height AS image_height, img.credits_json AS image_credits_json,
                  c.corrected_at AS correction_at, c.note_ar AS correction_note
           FROM edition_items ei
           JOIN topics t ON t.id = ei.topic_id
           JOIN sections s ON s.id = t.section_id
           JOIN briefs b ON b.id = ei.brief_id AND b.status = 'ok'
           JOIN articles a ON a.id = b.article_id
           LEFT JOIN article_images img ON img.article_id = a.id AND img.rights = 'allowed'
           LEFT JOIN corrections c ON c.edition_id = ei.edition_id AND c.article_id = a.id
           WHERE ei.edition_id = ?1`,
        )
        .bind(id)
        .all<ItemRow>();
      const { results: places } = await db
        .prepare(
          `SELECT ap.article_id, ap.place_id, p.name_ar, p.kind, p.lat, p.lon, ap.mention, ap.position
           FROM article_places ap
           JOIN places p ON p.id = ap.place_id
           WHERE ap.article_id IN (
             SELECT b.article_id FROM edition_items ei JOIN briefs b ON b.id = ei.brief_id WHERE ei.edition_id = ?1
           )`,
        )
        .bind(id)
        .all<PlaceRow>();
      return { edition, items: results, places };
    },
  };
}
