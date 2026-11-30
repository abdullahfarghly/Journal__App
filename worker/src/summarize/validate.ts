// Every model reply is checked here before it can be stored as publishable.
// We do not trust a model's own confidence: we check its words against the source.

export type Checked =
  | { status: 'ok'; headline: string; summary: string; evidence: string[]; warnings: string[] }
  | { status: 'abstain'; reason: string }
  | { status: 'rejected'; problems: string[] };

const ARABIC_DIGITS = /[٠-٩۰-۹]/g;
const toLatinDigits = (s: string) => s.replace(ARABIC_DIGITS, d => String((d.charCodeAt(0) & 0xf) % 10));

/** For matching quotes: same letters, forgiving only whitespace, quote marks and dashes. */
export function normalizeForMatch(s: string): string {
  return toLatinDigits(s.normalize('NFC'))
    .replace(/[‌-‏ـ]/g, '')
    .replace(/[“”«»„]/g, '"')
    .replace(/[‘’‚]/g, "'")
    .replace(/[–—−]/g, '-')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

/** Every number written in digits, as plain values: "1,200" and "١٢٠٠" are both 1200, "27٫25" is 27.25. */
export function numbersIn(s: string): Set<string> {
  const text = toLatinDigits(s).replace(/٫/g, '.').replace(/٬/g, ',');
  const out = new Set<string>();
  for (const m of text.matchAll(/\d+(?:[.,]\d+)*/g)) {
    const raw = m[0]!;
    // 1,200 / 2,300,000 are thousands; 2.3 / 27.25 are decimals.
    const value = /^\d{1,3}(,\d{3})+$/.test(raw) ? raw.replace(/,/g, '') : raw.replace(/,/g, '.');
    out.add(String(Number(value)));
    // A "3-1" score or "60% إلى 62%" are separate numbers already; nothing else to do.
  }
  return out;
}

const words = (s: string) => s.trim().split(/\s+/).filter(Boolean).length;

function arabicShare(s: string): number {
  const letters = s.match(/\p{L}/gu) ?? [];
  if (!letters.length) return 0;
  return letters.filter(c => /[؀-ۿݐ-ݿ]/.test(c)).length / letters.length;
}

const ALLOWED_OK = new Set(['status', 'headline', 'summary', 'evidence']);
const ALLOWED_ABSTAIN = new Set(['status', 'reason']);

/**
 * Parses and checks one reply against its source. Any change in format is a rejection, not a guess.
 */
export function validateReply(raw: string, source: string): Checked {
  let data: unknown;
  try {
    data = JSON.parse(raw.trim());
  } catch {
    return { status: 'rejected', problems: ['reply is not a JSON object'] };
  }
  if (typeof data !== 'object' || data === null || Array.isArray(data)) return { status: 'rejected', problems: ['reply is not a JSON object'] };
  const o = data as Record<string, unknown>;

  if (o.status === 'abstain') {
    const extra = Object.keys(o).filter(k => !ALLOWED_ABSTAIN.has(k));
    if (extra.length) return { status: 'rejected', problems: [`unexpected fields: ${extra.join(', ')}`] };
    if (typeof o.reason !== 'string' || !o.reason.trim() || o.reason.length > 300) return { status: 'rejected', problems: ['abstain needs a short reason'] };
    return { status: 'abstain', reason: o.reason.trim() };
  }
  if (o.status !== 'ok') return { status: 'rejected', problems: ['status must be ok or abstain'] };

  const problems: string[] = [];
  const warnings: string[] = [];
  const extra = Object.keys(o).filter(k => !ALLOWED_OK.has(k));
  if (extra.length) problems.push(`unexpected fields: ${extra.join(', ')}`);
  const headline = typeof o.headline === 'string' ? o.headline.trim() : '';
  const summary = typeof o.summary === 'string' ? o.summary.trim() : '';
  const evidence = Array.isArray(o.evidence) && o.evidence.every(e => typeof e === 'string') ? (o.evidence as string[]).map(e => e.trim()) : null;

  if (headline.length < 8 || headline.length > 120) problems.push('headline must be 8 to 120 characters');
  if (headline.includes('\n')) problems.push('headline must be one line');
  const n = words(summary);
  if (n < 15 || n > 90) problems.push(`summary has ${n} words; allowed 15 to 90`);
  else if (n < 35 || n > 60) warnings.push(`summary has ${n} words; target is 35 to 60`);
  if (/\n\s*\n/.test(summary)) problems.push('summary must be one paragraph');
  if (headline && arabicShare(headline) < 0.6) problems.push('headline is not Arabic');
  if (summary && arabicShare(summary) < 0.6) problems.push('summary is not Arabic');
  if (/https?:|www\.|<[a-z/!]/i.test(headline + summary)) problems.push('links or markup are not allowed in the text');
  if (headline && summary && normalizeForMatch(summary).startsWith(normalizeForMatch(headline).slice(0, 25))) problems.push('summary starts by repeating the headline');

  if (!evidence || evidence.length < 1 || evidence.length > 6) problems.push('evidence must hold 1 to 6 quotes');
  else {
    const src = normalizeForMatch(source);
    evidence.forEach((q, i) => {
      if (q.length < 6 || q.length > 400) problems.push(`evidence[${i}] length`);
      else if (!src.includes(normalizeForMatch(q))) problems.push(`evidence[${i}] is not a word-for-word quote from the source`);
    });
  }

  const known = numbersIn(source);
  const invented = [...numbersIn(`${headline} ${summary}`)].filter(x => !known.has(x));
  if (invented.length) problems.push(`numbers not in the source: ${invented.join(', ')}`);

  if (problems.length) return { status: 'rejected', problems };
  return { status: 'ok', headline, summary, evidence: evidence!, warnings };
}
