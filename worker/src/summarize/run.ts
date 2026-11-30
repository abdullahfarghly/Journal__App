// Summarise new or changed articles once, for everyone. Cached by article text + instruction version.
// Order: primary model, then fallback. If both fail the article gets no publishable brief and waits.
import type { SqlDb } from '../editions.ts';
import { PROMPT_VERSION, SummarizerError, type Summarizer } from './contract.ts';
import { validateReply } from './validate.ts';

export interface SummarizeOptions {
  db: SqlDb;
  /** Tried in order. Usually [gemini, workers-ai]; in tests [mock]. */
  chain: Summarizer[];
  now?: Date;
  /** Internal stop: model calls per UTC day across all adapters (mock not counted). */
  maxCallsPerDay?: number;
  /** Internal stop: estimated spend per UTC day, in millionths of a dollar. */
  maxCostMicrosPerDay?: number;
  maxArticles?: number;
}

export interface SummarizeResult {
  ok: number;
  abstained: number;
  rejected: number;
  failed: number;
  skippedForBudget: number;
  calls: number;
}

interface Pending {
  id: string;
  title: string;
  raw_text: string | null;
  description: string | null;
  language: string | null;
  content_hash: string;
}

export async function runSummaries(opts: SummarizeOptions): Promise<SummarizeResult> {
  const { db } = opts;
  const now = opts.now ?? new Date();
  const day = now.toISOString().slice(0, 10);
  const result: SummarizeResult = { ok: 0, abstained: 0, rejected: 0, failed: 0, skippedForBudget: 0, calls: 0 };

  // Only sources a person allowed both to process and to publish; only articles without a usable brief for this text.
  const { results: pending } = await db
    .prepare(
      `SELECT a.id, a.title, a.raw_text, a.description, a.language, a.content_hash
       FROM articles a JOIN sources s ON s.id = a.source_id
       WHERE s.allowed_to_process = 1 AND s.allowed_to_publish_summary = 1
         AND a.content_hash IS NOT NULL AND (a.raw_text IS NOT NULL OR a.description IS NOT NULL)
         AND NOT EXISTS (SELECT 1 FROM briefs b WHERE b.article_id = a.id AND b.content_hash = a.content_hash
                         AND b.prompt_version = ?1 AND b.status IN ('ok', 'abstain'))
       ORDER BY a.published_at DESC LIMIT ?2`,
    )
    .bind(PROMPT_VERSION, opts.maxArticles ?? 40)
    .all<Pending>();

  const spent = await db
    .prepare(`SELECT COUNT(*) AS calls, COALESCE(SUM(cost_micros), 0) AS cost FROM briefs WHERE is_mock = 0 AND substr(created_at, 1, 10) = ?1`)
    .bind(day)
    .first<{ calls: number; cost: number }>();
  let calls = spent?.calls ?? 0;
  let cost = spent?.cost ?? 0;

  for (const a of pending) {
    const text = (a.raw_text ?? a.description ?? '').trim();
    let done = false;
    for (const s of opts.chain) {
      if (!s.isMock && (calls >= (opts.maxCallsPerDay ?? 200) || cost >= (opts.maxCostMicrosPerDay ?? 300_000))) {
        result.skippedForBudget++;
        done = true; // the article waits for tomorrow, no other adapter is tried past the stop
        break;
      }
      const started = Date.now();
      let row: Record<string, unknown>;
      try {
        const reply = await s.complete({ id: a.id, title: a.title, text, language: a.language ?? 'und' });
        if (!s.isMock) {
          calls++;
          cost += reply.costMicros ?? 0;
        }
        result.calls++;
        const checked = validateReply(reply.raw, `${a.title}\n${text}`);
        row = {
          status: checked.status,
          headline: checked.status === 'ok' ? checked.headline : null,
          summary: checked.status === 'ok' ? checked.summary : null,
          evidence_json: checked.status === 'ok' ? JSON.stringify(checked.evidence) : null,
          abstain_reason: checked.status === 'abstain' ? checked.reason : null,
          problems_json: checked.status === 'rejected' ? JSON.stringify(checked.problems) : checked.status === 'ok' && checked.warnings.length ? JSON.stringify(checked.warnings) : null,
          tokens_in: reply.tokensIn ?? null,
          tokens_out: reply.tokensOut ?? null,
          cost_micros: reply.costMicros ?? 0,
          model: reply.model,
        };
      } catch (e) {
        const code = e instanceof SummarizerError ? e.code : 'provider';
        row = { status: 'rejected', problems_json: JSON.stringify([`${code}: ${e instanceof Error ? e.message : e}`]), model: s.model, cost_micros: 0 };
      }
      await insertBrief(db, a, s, row, Date.now() - started, now.toISOString());
      if (row.status === 'ok') result.ok++;
      else if (row.status === 'abstain') result.abstained++;
      if (row.status === 'ok' || row.status === 'abstain') {
        done = true;
        break;
      }
      // rejected or failed: try the next adapter in the chain
    }
    if (!done) result.failed++;
  }
  result.rejected = (
    await db.prepare(`SELECT COUNT(*) AS n FROM briefs WHERE status = 'rejected' AND created_at = ?1`).bind(now.toISOString()).first<{ n: number }>()
  )?.n ?? 0;
  return result;
}

async function insertBrief(db: SqlDb, a: Pending, s: Summarizer, row: Record<string, unknown>, latency: number, iso: string) {
  const id = `brief-${a.id}-${a.content_hash.slice(0, 8)}-${PROMPT_VERSION}-${s.name}-${Date.parse(iso).toString(36)}`;
  await db
    .prepare(
      `INSERT OR REPLACE INTO briefs (id, article_id, content_hash, prompt_version, model, status, headline, summary, evidence_json, created_at,
         adapter, is_mock, tokens_in, tokens_out, cost_micros, latency_ms, problems_json, abstain_reason)
       VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16, ?17, ?18)`,
    )
    .bind(
      id, a.id, a.content_hash, PROMPT_VERSION, row.model ?? s.model, row.status, row.headline ?? null, row.summary ?? null, row.evidence_json ?? null, iso,
      s.name, s.isMock ? 1 : 0, row.tokens_in ?? null, row.tokens_out ?? null, row.cost_micros ?? 0, latency, row.problems_json ?? null, row.abstain_reason ?? null,
    )
    .run();
}
