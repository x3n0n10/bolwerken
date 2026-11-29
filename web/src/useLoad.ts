import { useCallback, useEffect, useState } from 'react';
import { ApiError } from './api.ts';

// Runs `fn` on mount and when `deps` change; aborts the stale request. reload() runs it again.
export function useLoad<T>(fn: (signal: AbortSignal) => Promise<T>, deps: unknown[]) {
  const [state, setState] = useState<{ data: T | null; error: string; loading: boolean }>({ data: null, error: '', loading: true });
  const [n, setN] = useState(0);
  useEffect(() => {
    const ac = new AbortController();
    setState((s) => ({ ...s, error: '', loading: true }));
    fn(ac.signal)
      .then((data) => setState({ data, error: '', loading: false }))
      .catch((e) => { if (!ac.signal.aborted) setState({ data: null, error: e instanceof ApiError ? e.message : 'Er ging iets mis', loading: false }); });
    return () => ac.abort();
  }, [...deps, n]);
  return { ...state, reload: useCallback(() => setN((x) => x + 1), []) };
}
