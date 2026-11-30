import { d1EditionRepo } from './editions.ts';
import { runIngest } from './ingest/ingest.ts';
import { handleApi } from './router.ts';
import { summarizerChain, type SummarizerEnv } from './summarize/chain.ts';
import { runSummaries } from './summarize/run.ts';

export interface Env extends SummarizerEnv {
  DB: D1Database;
}

export default {
  async fetch(request, env): Promise<Response> {
    try {
      return await handleApi(request, d1EditionRepo(env.DB));
    } catch (error) {
      console.error('api_error', error instanceof Error ? error.message : error);
      return new Response(JSON.stringify({ error: { code: 'server_error', message: 'Something went wrong.' } }), {
        status: 500,
        headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
      });
    }
  },

  // The fetch step of the daily run. No schedule is configured yet (stage 5); locally it runs with
  // `npx wrangler dev --test-scheduled` and a request to /__scheduled.
  async scheduled(_event, env, ctx): Promise<void> {
    ctx.waitUntil(
      (async () => {
        const ingest = await runIngest({ db: env.DB, fetch: (url, init) => fetch(url, init) });
        console.log('ingest_run', JSON.stringify({ id: ingest.runId, status: ingest.status, sources: ingest.sources.map(s => [s.sourceId, s.status, s.created, s.updated]) }));
        const chain = summarizerChain(env);
        if (!chain.length) return console.warn('summaries_skipped', 'no summariser configured');
        const sums = await runSummaries({ db: env.DB, chain });
        console.log('summaries_run', JSON.stringify(sums));
      })().catch(e => console.error('scheduled_failed', e instanceof Error ? e.message : e)),
    );
  },
} satisfies ExportedHandler<Env>;
