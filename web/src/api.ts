import { parseEdition, type EditionDTO } from '../../shared/edition.ts';

export type LoadResult =
  | { kind: 'ok'; edition: EditionDTO; offline?: { savedAt: string | null } }
  | { kind: 'empty' }
  | { kind: 'error'; message: string };

/** Loads today's edition and re-checks it against the contract before anything is shown. */
export async function loadLatestEdition(signal?: AbortSignal): Promise<LoadResult> {
  let response: Response;
  try {
    response = await fetch('/api/editions/latest?market=eg', { signal, headers: { accept: 'application/json' } });
  } catch (error) {
    if (signal?.aborted) throw error;
    // No network and no saved edition (first visit, or the browser cleared it).
    return { kind: 'error', message: 'مفيش نت دلوقتي، ومفيش عدد محفوظ على الجهاز لسه. أول مرة تفتح الجورنال لازم يكون فيه نت، وبعدها آخر عدد قريته هيفتح حتى من غير نت.' };
  }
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
