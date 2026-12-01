// GOV.UK says which organisation published each story. A fixed table (written by a person, not a model)
// files the story under the closest topic, so one source can fill more than one section. Unknown → the
// source's default topic. The lead organisation (listed first) decides.
import { TOPIC_IDS } from '../../../shared/taxonomy.ts';

export const GOVUK_ORG_TOPICS: Readonly<Record<string, string>> = {
  // money
  'hm-treasury': 'business',
  'department-for-business-and-trade': 'business',
  'competition-and-markets-authority': 'business',
  'companies-house': 'business',
  'hm-revenue-customs': 'personal-finance',
  'the-pensions-regulator': 'personal-finance',
  'department-for-energy-security-and-net-zero': 'energy',
  ofgem: 'energy',
  // technology
  'department-for-science-innovation-and-technology': 'tech-industry',
  'ai-security-institute': 'ai',
  'national-cyber-security-centre': 'cybersecurity',
  ofcom: 'tech-industry',
  // science
  'uk-space-agency': 'space-science',
  'uk-research-and-innovation': 'studies',
  'met-office': 'climate',
  'department-for-environment-food-rural-affairs': 'climate',
  'environment-agency': 'climate',
  // wellbeing
  'department-of-health-and-social-care': 'health',
  'uk-health-security-agency': 'health',
  'medicines-and-healthcare-products-regulatory-agency': 'medical-research',
  'food-standards-agency': 'nutrition',
  // work
  'department-for-education': 'education',
  ofsted: 'education',
  ofqual: 'education',
  'department-for-work-and-pensions': 'careers',
  // sports and arts
  'sport-england': 'world-sport',
  'uk-sport': 'world-sport',
  'department-for-culture-media-and-sport': 'arts-heritage',
  'arts-council-england': 'arts-heritage',
};

for (const [org, topic] of Object.entries(GOVUK_ORG_TOPICS)) {
  if (!TOPIC_IDS.has(topic)) throw new Error(`govuk-topics: ${org} points to unknown topic ${topic}`);
}

/** Organisation slugs from a Search API result. Accepts objects with `slug` or plain strings; ignores anything else. */
export function orgSlugs(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const out: string[] = [];
  for (const v of value.slice(0, 10)) {
    const slug = typeof v === 'string' ? v : v && typeof v === 'object' && typeof (v as { slug?: unknown }).slug === 'string' ? (v as { slug: string }).slug : '';
    if (/^[a-z0-9-]{1,100}$/.test(slug)) out.push(slug);
  }
  return out;
}

export function topicForOrgs(slugs: string[]): string | undefined {
  for (const s of slugs) if (GOVUK_ORG_TOPICS[s]) return GOVUK_ORG_TOPICS[s];
  return undefined;
}
