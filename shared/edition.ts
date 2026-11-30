// The Edition contract: the one shape the server sends and the reader renders.
// It is deliberately separate from the SQL tables, so either side can change alone.

export type EditionStatus = 'archive' | 'complete' | 'partial';
export type Region = 'eg' | 'me' | 'world';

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
