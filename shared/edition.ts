// The Edition contract: the one shape the server sends and the reader renders.
// It is deliberately separate from the SQL tables, so either side can change alone.

export type EditionStatus = 'archive' | 'complete' | 'partial';
export type Region = 'eg' | 'me' | 'world';

export interface CreditDTO {
  text: string;
  href: string;
}

export interface ImageDTO {
  /** An https URL, or a photo we host ourselves under /photos/. */
  src: string;
  alt: string;
  caption?: string;
  width: number;
  height: number;
  /** Photographer and licence links. An image is never shown without at least one. */
  credits: CreditDTO[];
}

export type PlaceKind = 'city' | 'region' | 'country';

/**
 * A place a story happens in. Coordinates come from our own places table, never from a model.
 * `mention` is the exact words in the story that name the place, so a pin can always be checked
 * against the text the reader sees.
 */
export interface PlaceDTO {
  id: string;
  name: string;
  kind: PlaceKind;
  lat: number;
  lon: number;
  mention: string;
}

export interface StoryDTO {
  id: string;
  headline: string;
  summary: string;
  sourceUrl: string;
  publisher: string;
  place?: string;
  region?: Region;
  /** ISO date-time from the source. Missing means unknown: never guessed. */
  publishedAt?: string;
  image?: ImageDTO;
  /** Zero or more places named in the story. Missing means the story has no confirmed place. */
  places?: PlaceDTO[];
  /** Set when the summary changed after the edition was first published. */
  correction?: { at: string; note: string };
}

export interface SectionDTO {
  id: string;
  title: string;
  leadId: string;
  stories: StoryDTO[];
}

export interface EditionDTO {
  id: string;
  /** Local calendar date of the edition, YYYY-MM-DD. */
  date: string;
  /** IANA time zone the date belongs to, e.g. Africa/Cairo. */
  timezone: string;
  status: EditionStatus;
  sections: SectionDTO[];
}

export type ParseResult =
  | { ok: true; edition: EditionDTO }
  | { ok: false; problems: string[] };

const STATUSES: readonly string[] = ['archive', 'complete', 'partial'];
const REGIONS: readonly string[] = ['eg', 'me', 'world'];
const PLACE_KINDS: readonly string[] = ['city', 'region', 'country'];
const SLUG = /^[a-z0-9-]{1,64}$/;
const MAX_PLACES = 8;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const MAX_TEXT = 2000;

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);

/** Only https links may reach the reader; anything else (javascript:, http:, data:) is refused. */
export function isSafeHttpsUrl(value: unknown): value is string {
  if (typeof value !== 'string' || value.length > MAX_TEXT) return false;
  try {
    return new URL(value).protocol === 'https:';
  } catch {
    return false;
  }
}

const LOCAL_PHOTO = /^\/photos\/[a-z0-9-]+\.(jpg|jpeg|png|webp)$/;

/** Image sources: https anywhere, or our own /photos/ folder. */
export function isSafeImageSrc(value: unknown): value is string {
  return (typeof value === 'string' && LOCAL_PHOTO.test(value)) || isSafeHttpsUrl(value);
}

/**
 * Checks untrusted JSON against the contract and copies only known fields.
 * Returns every problem found, so a broken edition is easy to diagnose.
 */
export function parseEdition(input: unknown): ParseResult {
  const problems: string[] = [];
  const text = (o: Obj, key: string, where: string): string => {
    const v = o[key];
    if (typeof v !== 'string' || !v.trim() || v.length > MAX_TEXT) {
      problems.push(`${where}.${key}: missing or invalid text`);
      return '';
    }
    return v;
  };
  const optionalText = (o: Obj, key: string, where: string): string | undefined => {
    if (o[key] === undefined || o[key] === null) return undefined;
    return text(o, key, where);
  };

  if (!isObj(input)) return { ok: false, problems: ['edition: not an object'] };

  const id = text(input, 'id', 'edition');
  const date = text(input, 'date', 'edition');
  if (date && !DATE.test(date)) problems.push('edition.date: expected YYYY-MM-DD');
  const timezone = text(input, 'timezone', 'edition');
  const status = input.status;
  if (typeof status !== 'string' || !STATUSES.includes(status)) problems.push('edition.status: unknown value');

  const sections: SectionDTO[] = [];
  const seenStories = new Set<string>();
  if (!Array.isArray(input.sections)) {
    problems.push('edition.sections: expected a list');
  } else {
    input.sections.forEach((rawSection, si) => {
      const where = `sections[${si}]`;
      if (!isObj(rawSection)) return void problems.push(`${where}: not an object`);
      const stories: StoryDTO[] = [];
      if (!Array.isArray(rawSection.stories) || rawSection.stories.length === 0) {
        problems.push(`${where}.stories: expected a non-empty list`);
      } else {
        rawSection.stories.forEach((rawStory, ti) => {
          const sw = `${where}.stories[${ti}]`;
          if (!isObj(rawStory)) return void problems.push(`${sw}: not an object`);
          const story: StoryDTO = {
            id: text(rawStory, 'id', sw),
            headline: text(rawStory, 'headline', sw),
            summary: text(rawStory, 'summary', sw),
            sourceUrl: '',
            publisher: text(rawStory, 'publisher', sw),
          };
          if (isSafeHttpsUrl(rawStory.sourceUrl)) story.sourceUrl = rawStory.sourceUrl;
          else problems.push(`${sw}.sourceUrl: must be an https link`);
          const place = optionalText(rawStory, 'place', sw);
          if (place) story.place = place;
          if (rawStory.region !== undefined && rawStory.region !== null) {
            if (typeof rawStory.region === 'string' && REGIONS.includes(rawStory.region)) {
              story.region = rawStory.region as Region;
            } else problems.push(`${sw}.region: unknown value`);
          }
          const publishedAt = optionalText(rawStory, 'publishedAt', sw);
          if (publishedAt) {
            if (Number.isNaN(Date.parse(publishedAt))) problems.push(`${sw}.publishedAt: not a date`);
            else story.publishedAt = publishedAt;
          }
          if (rawStory.image !== undefined && rawStory.image !== null) {
            const image = parseImage(rawStory.image, `${sw}.image`, problems);
            if (image) story.image = image;
          }
          if (rawStory.correction !== undefined && rawStory.correction !== null) {
            const c = rawStory.correction;
            if (isObj(c) && typeof c.at === 'string' && !Number.isNaN(Date.parse(c.at)) && typeof c.note === 'string' && c.note.trim() && c.note.length <= 300) {
              story.correction = { at: c.at, note: c.note };
            } else problems.push(`${sw}.correction: needs a date and a short note`);
          }
          if (rawStory.places !== undefined && rawStory.places !== null) {
            const places = parsePlaces(rawStory.places, story, `${sw}.places`, problems);
            if (places.length) story.places = places;
          }
          if (story.id && seenStories.has(story.id)) problems.push(`${sw}.id: duplicate ${story.id}`);
          seenStories.add(story.id);
          stories.push(story);
        });
      }
      const section: SectionDTO = {
        id: text(rawSection, 'id', where),
        title: text(rawSection, 'title', where),
        leadId: text(rawSection, 'leadId', where),
        stories,
      };
      if (section.leadId && !stories.some(s => s.id === section.leadId)) {
        problems.push(`${where}.leadId: not one of the section's stories`);
      }
      sections.push(section);
    });
  }

  if (problems.length) return { ok: false, problems };
  return { ok: true, edition: { id, date, timezone, status: status as EditionStatus, sections } };
}

function parseImage(raw: unknown, where: string, problems: string[]): ImageDTO | null {
  if (!isObj(raw)) {
    problems.push(`${where}: not an object`);
    return null;
  }
  const before = problems.length;
  if (!isSafeImageSrc(raw.src)) problems.push(`${where}.src: must be https or /photos/`);
  if (typeof raw.alt !== 'string' || !raw.alt.trim() || raw.alt.length > MAX_TEXT) problems.push(`${where}.alt: required`);
  const size = (v: unknown) => typeof v === 'number' && Number.isInteger(v) && v > 0 && v <= 10000;
  if (!size(raw.width) || !size(raw.height)) problems.push(`${where}: width and height required`);
  const credits: CreditDTO[] = [];
  if (Array.isArray(raw.credits)) {
    for (const c of raw.credits) {
      if (isObj(c) && typeof c.text === 'string' && c.text.trim() && c.text.length <= 300 && isSafeHttpsUrl(c.href)) {
        credits.push({ text: c.text, href: c.href });
      } else problems.push(`${where}.credits: each needs text and an https link`);
    }
  }
  if (!credits.length) problems.push(`${where}.credits: at least one credit required`);
  if (raw.caption !== undefined && (typeof raw.caption !== 'string' || raw.caption.length > MAX_TEXT)) {
    problems.push(`${where}.caption: invalid text`);
  }
  if (problems.length > before) return null;
  const image: ImageDTO = {
    src: raw.src as string,
    alt: raw.alt as string,
    width: raw.width as number,
    height: raw.height as number,
    credits,
  };
  if (typeof raw.caption === 'string' && raw.caption.trim()) image.caption = raw.caption;
  return image;
}

/** True when `mention` is written word for word in the text the reader sees for this story. */
export function isMentioned(story: Pick<StoryDTO, 'headline' | 'summary' | 'place'>, mention: string): boolean {
  const m = mention.trim();
  return m.length > 0 && [story.headline, story.summary, story.place ?? ''].some(t => t.includes(m));
}

function parsePlaces(raw: unknown, story: StoryDTO, where: string, problems: string[]): PlaceDTO[] {
  if (!Array.isArray(raw) || raw.length > MAX_PLACES) {
    problems.push(`${where}: expected a list of at most ${MAX_PLACES}`);
    return [];
  }
  const out: PlaceDTO[] = [];
  raw.forEach((p, i) => {
    const w = `${where}[${i}]`;
    if (!isObj(p)) return void problems.push(`${w}: not an object`);
    const ok =
      typeof p.id === 'string' && SLUG.test(p.id) &&
      typeof p.name === 'string' && p.name.trim() !== '' && p.name.length <= 100 &&
      typeof p.kind === 'string' && PLACE_KINDS.includes(p.kind) &&
      typeof p.lat === 'number' && Number.isFinite(p.lat) && Math.abs(p.lat) <= 90 &&
      typeof p.lon === 'number' && Number.isFinite(p.lon) && Math.abs(p.lon) <= 180 &&
      typeof p.mention === 'string' && p.mention.length <= 100;
    if (!ok) return void problems.push(`${w}: invalid place`);
    if (!isMentioned(story, p.mention as string)) return void problems.push(`${w}.mention: not found in the story text`);
    if (out.some(q => q.id === p.id)) return void problems.push(`${w}.id: duplicate ${p.id as string}`);
    out.push({ id: p.id as string, name: p.name as string, kind: p.kind as PlaceKind, lat: p.lat as number, lon: p.lon as number, mention: p.mention as string });
  });
  return out;
}
