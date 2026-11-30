import { d1EditionRepo } from './editions.ts';
import { dailyTick } from './publish/daily.ts';
import { handleApi } from './router.ts';
import { summarizerChain, type SummarizerEnv } from './summarize/chain.ts';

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

  // The daily cycle: fetch at 05:30, summarise, publish at 09:30 Cairo time. The cron in wrangler.jsonc
  // wakes it every 15 minutes in the morning; each step runs at most once a day. Locally:
  // `npx wrangler dev --test-scheduled`, then open http://localhost:8787/__scheduled.
  async scheduled(event, env, ctx): Promise<void> {
    ctx.waitUntil(
      dailyTick({
        db: env.DB,
        now: new Date(event.scheduledTime),
        fetch: (url, init) => fetch(url, init),
        chain: summarizerChain(env),
        allowMock: env.ALLOW_MOCK_SUMMARIES === '1',
      }).then(
        r => console.log('daily_tick', JSON.stringify(r)),
        e => console.error('daily_tick_failed', e instanceof Error ? e.message : e),
      ),
    );
  },
} satisfies ExportedHandler<Env>;
