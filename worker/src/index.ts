import { d1EditionRepo } from './editions.ts';
import { dailyTick } from './publish/daily.ts';
import { deliverDue } from './push/deliver.ts';
import { checkVapid, type VapidKeys } from './push/vapid.ts';
import { handleApi } from './router.ts';
import { summarizerChain, type SummarizerEnv } from './summarize/chain.ts';

export interface Env extends SummarizerEnv {
  DB: D1Database;
  /** Web Push (VAPID). The private key is a secret: `npx wrangler secret put VAPID_PRIVATE_KEY`, or .dev.vars locally. */
  VAPID_PUBLIC_KEY?: string;
  VAPID_PRIVATE_KEY?: string;
  VAPID_SUBJECT?: string;
}

/** Notifications are on only when all three VAPID values are present and well formed. */
function vapidOf(env: Env): VapidKeys | null {
  const keys = { publicKey: env.VAPID_PUBLIC_KEY, privateKey: env.VAPID_PRIVATE_KEY, subject: env.VAPID_SUBJECT };
  return checkVapid(keys) ? keys : null;
}

export default {
  async fetch(request, env): Promise<Response> {
    try {
      return await handleApi(request, d1EditionRepo(env.DB), { db: env.DB, now: new Date(), publicKey: vapidOf(env)?.publicKey ?? null });
    } catch (error) {
      console.error('api_error', error instanceof Error ? error.message : error);
      return new Response(JSON.stringify({ error: { code: 'server_error', message: 'Something went wrong.' } }), {
        status: 500,
        headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
      });
    }
  },

  // The daily cycle: fetch at 05:30, summarise, publish at 09:30 Cairo time, then each reader's notification. The cron
  // wakes it every 15 minutes; each step runs at most once a day. Locally:
  // `npx wrangler dev --test-scheduled`, then open http://localhost:8787/cdn-cgi/handler/scheduled (the older /__scheduled is
  // answered by the app page here, because static files are served before the Worker).
  async scheduled(event, env, ctx): Promise<void> {
    const now = new Date(event.scheduledTime);
    ctx.waitUntil(
      (async () => {
        try {
          const tick = await dailyTick({ db: env.DB, now, fetch: (url, init) => fetch(url, init), chain: summarizerChain(env), allowMock: env.ALLOW_MOCK_SUMMARIES === '1' });
          console.log('daily_tick', JSON.stringify(tick));
        } catch (e) {
          console.error('daily_tick_failed', e instanceof Error ? e.message : e);
        }
        // Notifications go out only for a published edition, after the step above.
        const vapid = vapidOf(env);
        if (!vapid) return;
        try {
          const sent = await deliverDue({ db: env.DB, now, fetch: (url, init) => fetch(url, init), vapid });
          console.log('push_tick', JSON.stringify(sent));
        } catch (e) {
          console.error('push_tick_failed', e instanceof Error ? e.message : e);
        }
      })(),
    );
  },
} satisfies ExportedHandler<Env>;
