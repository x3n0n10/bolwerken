import { useCallback, useEffect, useRef, useState } from 'react';
import { errorText } from './api.ts';

// Runs `fn` on mount and when `deps` change (old data dropped); aborts the stale request.
// reload() runs it again and keeps the old data meanwhile and if it fails.
export function useLoad<T>(fn: (signal: AbortSignal) => Promise<T>, deps: unknown[]) {
  const [state, setState] = useState<{ data: T | null; error: string; loading: boolean }>({ data: null, error: '', loading: true });
  const [n, setN] = useState(0);
  const keep = useRef(false);
  useEffect(() => {
    const ac = new AbortController();
    const kept = keep.current;
    setState((s) => ({ data: kept ? s.data : null, error: '', loading: true }));
    keep.current = false;
    fn(ac.signal)
      .then((data) => setState({ data, error: '', loading: false }))
      .catch((e) => { if (!ac.signal.aborted) setState((s) => ({ data: kept ? s.data : null, error: errorText(e), loading: false })); });
    return () => ac.abort();
  }, [...deps, n]);
  return { ...state, reload: useCallback(() => { keep.current = true; setN((x) => x + 1); }, []) };
}
