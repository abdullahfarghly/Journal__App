// Cloudflare Workers AI. In the Worker it uses the AI binding; from a script it can use the REST API.
// Checked 2026-11-30 on developers.cloudflare.com: @cf/openai/gpt-oss-20b is listed, inside the free 10,000
// neurons/day, takes { messages, max_tokens, temperature, response_format }. Not confirmed from docs: whether
// it honours response_format, and where its reply text sits. We read the known shapes below and reject the rest.
import { INSTRUCTIONS, SummarizerError, articleMessage, type Summarizer } from './contract.ts';

export const WORKERS_AI_DEFAULT_MODEL = '@cf/openai/gpt-oss-20b';
/** Paid overage per million tokens. Inside the free daily neurons it costs 0. */
const PRICE = { inPerM: 0.2, outPerM: 0.3 };

export type AiRun = (model: string, input: Record<string, unknown>) => Promise<unknown>;

/** Text from the reply shapes Workers AI is known to use; null if none matches. */
export function replyText(out: unknown): string | null {
  if (typeof out === 'string') return out;
  if (!out || typeof out !== 'object') return null;
  const o = out as Record<string, any>;
  if (typeof o.response === 'string') return o.response;
  if (o.response && typeof o.response === 'object') return JSON.stringify(o.response);
  const choice = o.choices?.[0]?.message?.content;
  if (typeof choice === 'string') return choice;
  if (Array.isArray(o.output)) {
    const texts = o.output.flatMap((item: any) => (Array.isArray(item?.content) ? item.content : [])).filter((c: any) => c?.type === 'output_text' && typeof c.text === 'string');
    if (texts.length) return texts.map((c: any) => c.text).join('');
  }
  return null;
}

export function workersAiSummarizer(opts: { run: AiRun; model?: string; paidTier?: boolean }): Summarizer {
  const model = opts.model ?? WORKERS_AI_DEFAULT_MODEL;
  return {
    name: 'workers-ai',
    model,
    isMock: false,
    async complete(input) {
      let out: unknown;
      try {
        out = await opts.run(model, {
          messages: [
            { role: 'system', content: INSTRUCTIONS },
            { role: 'user', content: articleMessage(input) },
          ],
          max_tokens: 1500,
          temperature: 0.2,
          response_format: { type: 'json_object' },
        });
      } catch (e) {
        const msg = e instanceof Error ? e.message : String(e);
        throw new SummarizerError(/limit|quota|429|neuron/i.test(msg) ? 'quota' : 'provider', msg.slice(0, 300));
      }
      const text = replyText(out);
      if (!text) throw new SummarizerError('provider', 'Workers AI reply has an unknown shape');
      const usage = (out as { usage?: { prompt_tokens?: number; completion_tokens?: number } })?.usage;
      const costMicros = opts.paidTier ? Math.round((usage?.prompt_tokens ?? 0) * PRICE.inPerM + (usage?.completion_tokens ?? 0) * PRICE.outPerM) : 0;
      return { raw: text, model, ...(usage?.prompt_tokens !== undefined ? { tokensIn: usage.prompt_tokens } : {}), ...(usage?.completion_tokens !== undefined ? { tokensOut: usage.completion_tokens } : {}), costMicros };
    },
  };
}

/** REST transport for scripts on your machine (needs a free Cloudflare account id and an API token). */
export function workersAiRest(accountId: string, token: string, f: typeof fetch = fetch): AiRun {
  return async (model, input) => {
    const res = await f(`https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(accountId)}/ai/run/${model}`, {
      method: 'POST',
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      body: JSON.stringify(input),
    });
    if (!res.ok) throw new Error(`Workers AI answered ${res.status}`);
    const body = (await res.json()) as { result?: unknown };
    return body.result;
  };
}
