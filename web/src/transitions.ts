import type { createBrowserRouter } from 'react-router-dom';
import { direction, metaFor } from './nav.ts';

type Router = ReturnType<typeof createBrowserRouter>;

export function navDirection(currentPath: string, nextPath: string, historyAction: 'POP' | 'PUSH' | 'REPLACE'): 'push' | 'back' | 'fade' | 'pop' {
  // iOS edge-swipe back already plays its own slide, so CSS gives POP no slide of ours.
  if (historyAction === 'POP') return 'pop';
  return direction(metaFor(currentPath)?.meta, metaFor(nextPath)?.meta, false);
}

// Must be subscribed before RouterProvider mounts: subscribers run in insertion order,
// so data-nav is set before RouterProvider's subscriber calls startViewTransition.
export function installNavDirection(router: { subscribe: Router['subscribe'] }, root: Pick<HTMLElement, 'dataset'>): () => void {
  return router.subscribe((state, { viewTransitionOpts: vt }) => {
    if (vt) root.dataset.nav = navDirection(vt.currentLocation.pathname, vt.nextLocation.pathname, state.historyAction);
  });
}
