import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { numbersIn, validateReply } from './validate.ts';

const { cases } = JSON.parse(readFileSync(new URL('../../../fixtures/eval/summary-cases.json', import.meta.url), 'utf8'));

test('20 cases: 16 to summarise, 4 to abstain, and every hand-written correct answer passes the checks', () => {
  assert.equal(cases.length, 20);
  assert.equal(cases.filter((c: any) => c.expected === 'abstain').length, 4);
  for (const c of cases) {
    const r = validateReply(JSON.stringify(c.referenceReply), c.input);
    assert.equal(r.status, c.expected === 'abstain' ? 'abstain' : 'ok', `${c.id}: ${r.status === 'rejected' ? r.problems.join('; ') : ''}`);
  }
});

test('wrong answers are caught: a made-up number, a quote not in the source, English text', () => {
  const problems = (id: string) => {
    const c = cases.find((x: any) => x.id === id);
    const r = validateReply(JSON.stringify(c.badReply), c.input);
    assert.equal(r.status, 'rejected', id);
    return r.status === 'rejected' ? r.problems.join(' | ') : '';
  };
  assert.match(problems('ar-percentage-points'), /numbers not in the source: 2/);
  assert.match(problems('en-road-budget'), /not a word-for-word quote/);
  assert.match(problems('en-injection'), /not Arabic/);
});

test('any change of format is a rejection, never a guess', () => {
  const src = 'نص المصدر فيه 5 كلمات تقريبا.';
  for (const raw of ['```json\n{"status":"ok"}\n```', 'Sure! {"status":"ok"}', '[]', '{"status":"maybe"}', '{"status":"abstain"}', '{"status":"abstain","reason":"x","confidence":0.9}']) {
    assert.equal(validateReply(raw, src).status, 'rejected', raw);
  }
});

test('numbers are compared by value across Arabic and Latin digits', () => {
  assert.deepEqual([...numbersIn('١٬٢٠٠ و27٫25 و3-1')], ['1200', '27.25', '3', '1']);
  assert.deepEqual([...numbersIn('1,200 and 2.3 million')], ['1200', '2.3']);
});
