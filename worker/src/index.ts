import { d1EditionRepo } from './editions.ts';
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
} satisfies ExportedHandler<Env>;
