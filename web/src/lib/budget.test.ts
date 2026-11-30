import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { EditionDTO } from '../../../shared/edition.ts';
import { planEdition, readingMinutes } from './budget.ts';

const story = (id: string) => ({ id, headline: id, summary: id, sourceUrl: `https://x.test/${id}`, publisher: 'p' });
const section = (id: string, n: number, lead = 0) => ({
  id, title: id, leadId: `${id}-${lead}`, stories: Array.from({ length: n }, (_, i) => story(`${id}-${i}`)),
});
const edition = (...sections: ReturnType<typeof section>[]): EditionDTO =>
  ({ id: 'e', date: '2026-12-01', timezone: 'Africa/Cairo', status: 'complete', sections });

test('every chosen topic gets its lead before any topic gets a second story', () => {
  const plan = planEdition(edition(section('a', 20, 3), section('b', 20), section('c', 20)), null, 10);
  assert.equal(plan.storyCount, 12);
  assert.equal(plan.skipped, 48);
  assert.deepEqual(plan.edition.sections.map(s => s.stories.length), [4, 4, 4]);
  assert.ok(plan.edition.sections[0]!.stories.some(s => s.id === 'a-3'), 'lead kept');
});

test('order inside a section stays as published', () => {
  const plan = planEdition(edition(section('a', 5, 4)), null, 10);
  assert.deepEqual(plan.edition.sections[0]!.stories.map(s => s.id), ['a-0', 'a-1', 'a-2', 'a-3', 'a-4']);
});

test('only the reader topics, in edition order', () => {
  const plan = planEdition(edition(section('a', 2), section('b', 2), section('c', 2)), ['c', 'a'], 30);
  assert.deepEqual(plan.edition.sections.map(s => s.id), ['a', 'c']);
  assert.equal(plan.usedAllTopics, false);
});

test('topics that are not in today\'s edition fall back to everything, and say so', () => {
  const plan = planEdition(edition(section('a', 2)), ['gone'], 20);
  assert.equal(plan.usedAllTopics, true);
  assert.equal(plan.storyCount, 2);
});

test('reading time estimate', () => {
  assert.equal(readingMinutes(24), 16);
  assert.equal(readingMinutes(0), 1);
});
