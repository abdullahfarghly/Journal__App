import { d1EditionRepo } from './editions.ts';
import { runIngest } from './ingest/ingest.ts';
import { handleApi } from './router.ts';

export interface Env {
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
      runIngest({ db: env.DB, fetch: (url, init) => fetch(url, init) }).then(
        r => console.log('ingest_run', JSON.stringify({ id: r.runId, status: r.status, sources: r.sources.map(s => [s.sourceId, s.status, s.created, s.updated]) })),
        e => console.error('ingest_failed', e instanceof Error ? e.message : e),
      ),
    );
  },
} satisfies ExportedHandler<Env>;
