import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { TAXONOMY, TOPIC_IDS } from './taxonomy.ts';

test('35 unique topics in 8 sections, and the migration holds exactly the same list', () => {
  assert.equal(TAXONOMY.length, 8);
  assert.equal(TOPIC_IDS.size, 35);
  const sql = readFileSync(new URL('../db/migrations/0005_taxonomy.sql', import.meta.url), 'utf8');
  const fromSql = [...sql.matchAll(/INSERT INTO topics \(id, section_id, title_ar, position\) VALUES \('([^']+)', '([^']+)', '([^']+)'/g)].map(m => `${m[2]}/${m[1]}/${m[3]}`);
  const fromCode = TAXONOMY.flatMap(s => s.topics.map(t => `${s.id}/${t.id}/${t.title}`));
  assert.deepEqual(fromSql, fromCode);
  // The archive edition's own ids must never collide with the real taxonomy.
  for (const id of ['politics', 'sport', 'economy', 'space', 'tech', 'culture']) {
    assert.equal(TOPIC_IDS.has(id) || TAXONOMY.some(s => s.id === id), false, id);
  }
});
