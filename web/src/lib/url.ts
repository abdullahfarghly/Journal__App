import { useCallback, useEffect, useState } from 'react';

/**
 * Reader position lives in the address (?file=politics, ?s=2&open=1 ...), so the phone's
 * back button and a refresh both land in the same place. No router library needed.
 */
export function useUrlParams() {
  const [params, setParams] = useState(() => new URLSearchParams(location.search));

  useEffect(() => {
    const onPop = () => setParams(new URLSearchParams(location.search));
    addEventListener('popstate', onPop);
    return () => removeEventListener('popstate', onPop);
  }, []);

  /** Moves to new params. Saves the current scroll so going back restores it. */
  const go = useCallback((next: Record<string, string | null>, opts: { replace?: boolean; keep?: boolean } = {}) => {
    const url = new URL(location.href);
    if (!opts.keep) url.search = '';
    for (const [k, v] of Object.entries(next)) {
      if (v === null) url.searchParams.delete(k);
      else url.searchParams.set(k, v);
    }
    history.replaceState({ ...(history.state ?? {}), scrollY }, '');
    const inApp = opts.replace ? Boolean(history.state?.inApp) : true;
    if (opts.replace) history.replaceState({ scrollY: 0, inApp }, '', url);
    else history.pushState({ scrollY: 0, inApp }, '', url);
    setParams(new URLSearchParams(url.search));
  }, []);

  /** Back inside the app when we came from an earlier view; otherwise (deep link) jump to the fallback. */
  const back = useCallback(
    (fallback: Record<string, string | null>) => {
      if (history.state?.inApp) history.back();
      else go(fallback, { replace: true });
    },
    [go],
  );

  return { params, go, back };
}

/** After a view change: restore scroll on back/forward, else go to top, then move focus to the view heading. */
export function useViewEntry(key: string, headingId: string) {
  useEffect(() => {
    const saved = typeof history.state?.scrollY === 'number' ? history.state.scrollY : 0;
    window.scrollTo({ top: saved, behavior: 'instant' as ScrollBehavior });
    if (saved === 0) document.getElementById(headingId)?.focus({ preventScroll: true });
  }, [key, headingId]);
}
