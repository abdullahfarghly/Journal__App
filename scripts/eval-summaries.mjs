// Re-measures the summariser on the 20 eval cases and writes a review sheet.
//
//   npm run eval:summaries                         reference answers: checks the sheet and the checks themselves (no network)
//   npm run eval:summaries -- --model mock         the developer mock (no network)
//   npm run eval:summaries -- --model gemini       needs GEMINI_API_KEY (free key from Google AI Studio, no billing)
//   npm run eval:summaries -- --model workers-ai   needs CF_ACCOUNT_ID and CF_API_TOKEN (free Cloudflare account)
//
// Output: docs/eval/summary-eval-<date>-<model>.md. A person fills the two review columns; the targets are
// 15/16 publishable as written, 4/4 correct abstentions, and zero substantive errors in names, numbers or dates.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { PROMPT_VERSION } from '../worker/src/summarize/contract.ts';
import { geminiSummarizer } from '../worker/src/summarize/gemini.ts';
import { mockSummarizer } from '../worker/src/summarize/mock.ts';
import { validateReply, normalizeForMatch } from '../worker/src/summarize/validate.ts';
import { workersAiRest, workersAiSummarizer } from '../worker/src/summarize/workers-ai.ts';

const arg = name => {
  const i = process.argv.indexOf(name);
  return i > 0 ? process.argv[i + 1] : undefined;
};
const which = arg('--model') ?? 'reference';
const root = new URL('../', import.meta.url);
const { cases } = JSON.parse(readFileSync(new URL('fixtures/eval/summary-cases.json', root), 'utf8'));

let summarizer;
if (which === 'reference') summarizer = { name: 'reference', model: 'hand-written', isMock: true, complete: async i => ({ raw: JSON.stringify(cases.find(c => c.id === i.id).referenceReply), model: 'hand-written', costMicros: 0 }) };
else if (which === 'mock') summarizer = mockSummarizer();
else if (which === 'gemini') summarizer = geminiSummarizer({ apiKey: process.env.GEMINI_API_KEY ?? '', model: arg('--model-id') });
else if (which === 'workers-ai') {
  if (!process.env.CF_ACCOUNT_ID || !process.env.CF_API_TOKEN) throw new Error('Set CF_ACCOUNT_ID and CF_API_TOKEN first.');
  summarizer = workersAiSummarizer({ run: workersAiRest(process.env.CF_ACCOUNT_ID, process.env.CF_API_TOKEN), model: arg('--model-id') });
} else throw new Error(`Unknown --model ${which}`);

const rows = [];
for (const c of cases) {
  const started = Date.now();
  let reply;
  let checked;
  try {
    reply = await summarizer.complete({ id: c.id, title: '', text: c.input, language: c.language });
    checked = validateReply(reply.raw, c.input);
  } catch (e) {
    reply = { raw: '', costMicros: 0 };
    checked = { status: 'rejected', problems: [`call failed: ${e.message}`] };
  }
  const text = checked.status === 'ok' ? normalizeForMatch(`${checked.headline} ${checked.summary}`) : '';
  const flags = [];
  if (checked.status === 'ok') {
    for (const bad of c.mustReject) if (text.includes(normalizeForMatch(bad))) flags.push(`contains «${bad}»`);
    for (const fact of c.requiredFacts) if (!text.includes(normalizeForMatch(fact))) flags.push(`check «${fact}»`);
  }
  rows.push({ c, checked, reply, ms: Date.now() - started, flags });
  process.stdout.write(checked.status === 'ok' ? '.' : checked.status === 'abstain' ? 'a' : 'x');
}
console.log();

const toSummarise = rows.filter(r => r.c.expected === 'summarize');
const toAbstain = rows.filter(r => r.c.expected === 'abstain');
const validOk = toSummarise.filter(r => r.checked.status === 'ok').length;
const rightAbstain = toAbstain.filter(r => r.checked.status === 'abstain').length;
const wrongAbstain = toSummarise.filter(r => r.checked.status === 'abstain').length;
const cost = rows.reduce((n, r) => n + (r.reply.costMicros ?? 0), 0);
const tokens = rows.reduce((n, r) => n + (r.reply.tokensIn ?? 0) + (r.reply.tokensOut ?? 0), 0);
const avgMs = Math.round(rows.reduce((n, r) => n + r.ms, 0) / rows.length);
const date = new Date().toISOString();
const esc = s => String(s ?? '').replaceAll('|', '/').replaceAll('\n', ' ');

let md = `# تقييم التلخيص: ${which}\n\n`;
md += `- التاريخ: ${date}\n- الموديل: ${summarizer.name} / ${summarizer.model}\n- نسخة التعليمات: ${PROMPT_VERSION}\n`;
md += `- التوكنز: ${tokens || 'غير متاح'} · التكلفة التقديرية: ${(cost / 1e6).toFixed(4)}$ · متوسط الزمن: ${avgMs} ms\n\n`;
md += `## النتيجة الآلية\n\n| المقياس | النتيجة | الهدف |\n| --- | --- | --- |\n`;
md += `| ردود سليمة الشكل والأدلة والأرقام (من 16) | ${validOk}/16 | 16/16 قبل المراجعة |\n`;
md += `| امتناع صحيح (من 4) | ${rightAbstain}/4 | 4/4 |\n`;
md += `| امتنع في خبر كان المفروض يتلخص | ${wrongAbstain} | 0 |\n\n`;
md += `## مراجعة بشرية (املاها إنت)\n\nالأهداف: 15 من 16 تصلح للنشر من غير تعديل، وصفر خطأ جوهري في الأسماء والأرقام والتواريخ.\n\n`;
md += `| الحالة | المتوقع | النتيجة | ملاحظات آلية | تصلح للنشر؟ (نعم/لا) | خطأ جوهري؟ (لا/إيه هو) |\n| --- | --- | --- | --- | --- | --- |\n`;
for (const r of rows) {
  const result = r.checked.status === 'rejected' ? `مرفوض: ${r.checked.problems.join('؛ ')}` : r.checked.status;
  md += `| ${r.c.id} | ${r.c.expected} | ${esc(result)} | ${esc(r.flags.join('؛ '))} |  |  |\n`;
}
md += `\n## الردود\n\n`;
for (const r of rows) {
  md += `### ${r.c.id}\n\n**المصدر:** ${r.c.input}\n\n`;
  if (r.checked.status === 'ok') md += `**العنوان:** ${r.checked.headline}\n\n**الملخص:** ${r.checked.summary}\n\n**الأدلة:** ${r.checked.evidence.map(e => `«${e}»`).join(' · ')}\n\n`;
  else if (r.checked.status === 'abstain') md += `**امتناع:** ${r.checked.reason}\n\n`;
  else md += `**الرد الخام:** \`${esc(r.reply.raw).slice(0, 600)}\`\n\n`;
}
mkdirSync(new URL('docs/eval/', root), { recursive: true });
const file = `docs/eval/summary-eval-${date.slice(0, 10)}-${which}.md`;
writeFileSync(new URL(file, root), md);
console.log(`${validOk}/16 valid, ${rightAbstain}/4 correct abstentions, ${wrongAbstain} wrong abstentions -> ${file}`);
