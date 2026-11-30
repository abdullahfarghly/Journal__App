import { parseEdition, type EditionDTO } from '../../shared/edition.ts';

export type LoadResult =
  | { kind: 'ok'; edition: EditionDTO; offline?: { savedAt: string | null } }
  | { kind: 'empty' }
  | { kind: 'error'; message: string };

/** The notification opens /edition/<id>: that exact edition, not whatever is latest by then. */
export function editionIdFromPath(pathname = location.pathname): string | null {
  return pathname.match(/^\/edition\/([a-z0-9-]{1,64})\/?$/)?.[1] ?? null;
}

/** Loads today's edition (or the one named in the address) and re-checks it against the contract before anything is shown. */
export async function loadLatestEdition(signal?: AbortSignal, editionId: string | null = editionIdFromPath()): Promise<LoadResult> {
  let response: Response;
  const path = editionId ? `/api/editions/${editionId}` : '/api/editions/latest?market=eg';
  try {
    response = await fetch(path, { signal, headers: { accept: 'application/json' } });
  } catch (error) {
    if (signal?.aborted) throw error;
    // No network and no saved edition (first visit, or the browser cleared it).
    return { kind: 'error', message: 'مفيش نت دلوقتي، ومفيش عدد محفوظ على الجهاز لسه. أول مرة تفتح الجورنال لازم يكون فيه نت، وبعدها آخر عدد قريته هيفتح حتى من غير نت.' };
  }
  if (response.status === 404 && editionId) return { kind: 'error', message: 'العدد ده مش موجود. افتح الجورنال من الأول عشان تشوف آخر عدد.' };
  if (response.status === 404) return { kind: 'empty' };
  if (response.status === 503 && response.headers.get('x-mj-offline') === '1') {
    return { kind: 'error', message: 'مفيش نت دلوقتي، ومفيش عدد محفوظ على الجهاز لسه. أول مرة تفتح الجورنال لازم يكون فيه نت، وبعدها آخر عدد قريته هيفتح حتى من غير نت.' };
  }
  if (!response.ok) return { kind: 'error', message: `السيرفر رد بخطأ (${response.status}).` };

  const result = parseEdition(await response.json().catch(() => null));
  if (!result.ok) {
    console.warn('Edition rejected by contract', result.problems);
    return { kind: 'error', message: 'العدد وصل بشكل غير سليم، فمش هنعرضه.' };
  }
  // The service worker marks answers it served from the phone's own copy.
  const offline = response.headers.get('x-mj-offline') === '1' ? { savedAt: response.headers.get('x-mj-saved-at') } : undefined;
  return { kind: 'ok', edition: result.edition, ...(offline ? { offline } : {}) };
}

/** Today's date in Cairo, YYYY-MM-DD. */
export function cairoToday(now = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Cairo' }).format(now);
}
