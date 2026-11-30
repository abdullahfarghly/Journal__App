import { parseEdition, type EditionDTO } from '../../shared/edition.ts';

export type LoadResult =
  | { kind: 'ok'; edition: EditionDTO }
  | { kind: 'empty' }
  | { kind: 'error'; message: string };

/** Loads today's edition and re-checks it against the contract before anything is shown. */
export async function loadLatestEdition(signal?: AbortSignal): Promise<LoadResult> {
  let response: Response;
  try {
    response = await fetch('/api/editions/latest?market=eg', { signal, headers: { accept: 'application/json' } });
  } catch (error) {
    if (signal?.aborted) throw error;
    return { kind: 'error', message: 'مفيش اتصال بالسيرفر. اتأكد إن السيرفر المحلي شغال.' };
  }
  if (response.status === 404) return { kind: 'empty' };
  if (!response.ok) return { kind: 'error', message: `السيرفر رد بخطأ (${response.status}).` };

  const result = parseEdition(await response.json().catch(() => null));
  if (!result.ok) {
    console.warn('Edition rejected by contract', result.problems);
    return { kind: 'error', message: 'العدد وصل بشكل غير سليم، فمش هنعرضه.' };
  }
  return { kind: 'ok', edition: result.edition };
}
