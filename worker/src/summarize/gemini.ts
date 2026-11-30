// Google Gemini (generateContent REST). The key is a server secret (GEMINI_API_KEY); it never reaches the reader app.
// Checked 2026-11-30 against ai.google.dev: endpoint, x-goog-api-key header, JSON text in candidates[0].content.parts[0].text.
// Not confirmed from docs (confirm on the first live call): systemInstruction, responseJsonSchema and usageMetadata names.
// If the reply shape changes, validateReply rejects it; nothing is guessed.
import { INSTRUCTIONS, OUTPUT_SCHEMA, SummarizerError, articleMessage, type Summarizer } from './contract.ts';

export const GEMINI_DEFAULT_MODEL = 'gemini-3.1-flash-lite';
/** Paid prices per million tokens (ai.google.dev/gemini-api/docs/pricing, 2026-11-30). The free tier costs 0. */
const PRICE = { inPerM: 0.25, outPerM: 1.5 };

type Fetcher = (url: string, init: RequestInit) => Promise<Response>;

export function geminiSummarizer(opts: { apiKey: string; model?: string; paidTier?: boolean; fetch?: Fetcher; timeoutMs?: number }): Summarizer {
  const model = opts.model ?? GEMINI_DEFAULT_MODEL;
  const doFetch: Fetcher = opts.fetch ?? ((u, i) => fetch(u, i));
  if (!opts.apiKey) throw new SummarizerError('config', 'GEMINI_API_KEY is not set');
  return {
    name: 'gemini',
    model,
    isMock: false,
    async complete(input) {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), opts.timeoutMs ?? 30_000);
      let res: Response;
      try {
        res = await doFetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`, {
          method: 'POST',
          signal: controller.signal,
          headers: { 'content-type': 'application/json', 'x-goog-api-key': opts.apiKey },
          body: JSON.stringify({
            systemInstruction: { parts: [{ text: INSTRUCTIONS }] },
            contents: [{ role: 'user', parts: [{ text: articleMessage(input) }] }],
            generationConfig: { temperature: 0.2, maxOutputTokens: 1024, responseMimeType: 'application/json', responseJsonSchema: OUTPUT_SCHEMA },
          }),
        });
      } catch (e) {
        throw new SummarizerError('network', e instanceof Error ? e.message : 'network error');
      } finally {
        clearTimeout(timer);
      }
      if (res.status === 429) throw new SummarizerError('quota', 'Gemini quota reached (429)');
      if (!res.ok) throw new SummarizerError('provider', `Gemini answered ${res.status}`);
      const data = (await res.json().catch(() => null)) as {
        candidates?: { content?: { parts?: { text?: string }[] } }[];
        usageMetadata?: { promptTokenCount?: number; candidatesTokenCount?: number; thoughtsTokenCount?: number };
      } | null;
      const text = data?.candidates?.[0]?.content?.parts?.map(p => p.text ?? '').join('') ?? '';
      if (!text) throw new SummarizerError('provider', 'Gemini reply has no text');
      const tokensIn = data?.usageMetadata?.promptTokenCount;
      const tokensOut = (data?.usageMetadata?.candidatesTokenCount ?? 0) + (data?.usageMetadata?.thoughtsTokenCount ?? 0) || undefined;
      const costMicros = opts.paidTier ? Math.round(((tokensIn ?? 0) * PRICE.inPerM + (tokensOut ?? 0) * PRICE.outPerM)) : 0;
      return { raw: text, model, ...(tokensIn !== undefined ? { tokensIn } : {}), ...(tokensOut !== undefined ? { tokensOut } : {}), costMicros };
    },
  };
}
