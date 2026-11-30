import type { EditionRepo } from './editions.ts';
import { rowsToEdition } from './editions.ts';
import { handlePushApi, type PushApiEnv } from './push/api.ts';

const MARKETS = new Set(['eg']);
const EDITION_ID = /^[a-z0-9-]{1,64}$/;

const SECURITY_HEADERS = {
  'content-type': 'application/json; charset=utf-8',
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'no-referrer',
};

function json(body: unknown, status = 200, cache = 'no-store'): Response {
  return new Response(JSON.stringify(body), { status, headers: { ...SECURITY_HEADERS, 'cache-control': cache } });
}

const fail = (status: number, code: string, message: string) => json({ error: { code, message } }, status);

/** All /api routes. Editions are read-only; only /api/push writes (a browser's own subscription). No route calls a model. */
export async function handleApi(request: Request, repo: EditionRepo, push?: PushApiEnv): Promise<Response> {
  const url = new URL(request.url);
  if (url.pathname.startsWith('/api/push/')) {
    if (!push) return fail(404, 'push_off', 'Notifications are not set up on this server yet.');
    return handlePushApi(request, url, push);
  }
  if (request.method !== 'GET') return fail(405, 'method_not_allowed', 'Only GET is supported here.');

  if (url.pathname === '/api/health') return json({ ok: true });

  if (url.pathname === '/api/editions/latest') {
    const market = url.searchParams.get('market') ?? 'eg';
    if (!MARKETS.has(market)) return fail(400, 'bad_market', 'Unknown market.');
    const id = await repo.latestId(market);
    if (!id) return fail(404, 'no_edition', 'No published edition yet.');
    return sendEdition(repo, id);
  }

  const match = url.pathname.match(/^\/api\/editions\/([^/]+)$/);
  if (match) {
    const id = decodeURIComponent(match[1]!);
    if (!EDITION_ID.test(id)) return fail(400, 'bad_id', 'Invalid edition id.');
    return sendEdition(repo, id);
  }

  return fail(404, 'not_found', 'No such API route.');
}

async function sendEdition(repo: EditionRepo, id: string): Promise<Response> {
  const loaded = await repo.load(id);
  if (!loaded) return fail(404, 'no_edition', 'Edition not found.');
  // A published edition never changes in place (corrections get a new revision), so it can be cached briefly.
  return json(rowsToEdition(loaded.edition, loaded.items, loaded.places), 200, 'public, max-age=300');
}
