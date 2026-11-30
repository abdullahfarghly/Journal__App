import type { EditionDTO, SectionDTO, StoryDTO } from '../../../shared/edition.ts';
import type { Minutes } from './prefs.ts';

/** About 40 seconds for a headline plus one paragraph, read with attention. */
export const SECONDS_PER_STORY = 40;
export const STORIES_FOR: Record<Minutes, number> = { 10: 12, 20: 25, 30: 35 };

export const readingMinutes = (storyCount: number) => Math.max(1, Math.round((storyCount * SECONDS_PER_STORY) / 60));

export interface Plan {
  edition: EditionDTO;
  /** True when the reader's topics matched nothing in this edition, so every topic is shown. */
  usedAllTopics: boolean;
  storyCount: number;
  /** Stories left out to stay inside the chosen reading time. */
  skipped: number;
}

/**
 * Builds the reader's own edition: only their topics, and only as many stories as their time allows.
 * Each topic's lead comes first, then the rest are taken in turns across topics, so no topic is starved.
 * Order inside every section stays as published.
 */
export function planEdition(edition: EditionDTO, topics: string[] | null, minutes: Minutes): Plan {
  let sections = topics ? edition.sections.filter(s => topics.includes(s.id)) : edition.sections;
  const usedAllTopics = topics !== null && sections.length === 0;
  if (usedAllTopics) sections = edition.sections;

  const limit = STORIES_FOR[minutes];
  const chosen = new Set<string>();
  const queues = sections.map(s => {
    const lead = s.stories.find(t => t.id === s.leadId) ?? s.stories[0];
    return [lead, ...s.stories.filter(t => t !== lead)].filter((t): t is StoryDTO => !!t);
  });
  for (let round = 0; chosen.size < limit && queues.some(q => q.length > round); round++) {
    for (const q of queues) {
      const story = q[round];
      if (story && chosen.size < limit) chosen.add(story.id);
    }
  }

  const trimmed: SectionDTO[] = sections
    .map(s => ({ ...s, stories: s.stories.filter(t => chosen.has(t.id)) }))
    .filter(s => s.stories.length > 0);
  const total = sections.reduce((n, s) => n + s.stories.length, 0);
  return { edition: { ...edition, sections: trimmed }, usedAllTopics, storyCount: chosen.size, skipped: total - chosen.size };
}
