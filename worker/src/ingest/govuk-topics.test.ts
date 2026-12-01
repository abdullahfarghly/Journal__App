import { test } from 'node:test';
import assert from 'node:assert/strict';
import { orgSlugs, topicForOrgs } from './govuk-topics.ts';

test('GOV.UK stories are filed by their lead organisation, from a fixed table', () => {
  assert.equal(topicForOrgs(orgSlugs([{ slug: 'hm-treasury', title: 'HM Treasury' }])), 'business');
  assert.equal(topicForOrgs(orgSlugs(['met-office'])), 'climate');
  assert.equal(topicForOrgs(orgSlugs([{ slug: 'department-for-transport' }, { slug: 'department-for-education' }])), 'education', 'first known one wins');
  assert.equal(topicForOrgs(orgSlugs([{ slug: 'department-for-transport' }])), undefined, 'unknown: the source default applies');
  assert.deepEqual(orgSlugs('hm-treasury'), []);
  assert.deepEqual(orgSlugs([{ slug: '../../etc' }, { slug: 42 }, null, 'UPPER']), []);
});
