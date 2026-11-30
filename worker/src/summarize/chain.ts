// Which summarisers run, in order, from what the Worker has been given. Secrets stay on the server.
import type { Summarizer } from './contract.ts';
import { geminiSummarizer } from './gemini.ts';
import { mockSummarizer } from './mock.ts';
import { workersAiSummarizer, type AiRun } from './workers-ai.ts';

export interface SummarizerEnv {
  /** Secret, set with `npx wrangler secret put GEMINI_API_KEY`. Never in code, the repo, or the reader app. */
  GEMINI_API_KEY?: string;
  GEMINI_MODEL?: string;
  /** Workers AI binding, added to wrangler.jsonc in stage 5 together with the schedule. */
  AI?: { run: AiRun };
  WORKERS_AI_MODEL?: string;
  /** "1" only on a developer machine: lets the mock fill in when no model is configured. */
  ALLOW_MOCK_SUMMARIES?: string;
}

/** Gemini first, Workers AI second. With neither, only the clearly marked mock, and only if allowed. */
export function summarizerChain(env: SummarizerEnv): Summarizer[] {
  const chain: Summarizer[] = [];
  if (env.GEMINI_API_KEY) chain.push(geminiSummarizer({ apiKey: env.GEMINI_API_KEY, ...(env.GEMINI_MODEL ? { model: env.GEMINI_MODEL } : {}) }));
  if (env.AI) chain.push(workersAiSummarizer({ run: (m, i) => env.AI!.run(m, i), ...(env.WORKERS_AI_MODEL ? { model: env.WORKERS_AI_MODEL } : {}) }));
  if (!chain.length && env.ALLOW_MOCK_SUMMARIES === '1') chain.push(mockSummarizer());
  return chain;
}
