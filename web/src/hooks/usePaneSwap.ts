import { useEffect, useState } from 'react';

import { type AgentView, viewKey } from '@/lib/agent-view';

// Until what comes in has settled.
const SWAP_MS = 240;

type PaneSwap = {
  leaving: AgentView | null;
  // Whether it goes back to what was there before.
  back: boolean;
};

/** Keeps the view that was on show until the one that takes its place is there. */
export function usePaneSwap(view: AgentView, depth: number): PaneSwap {
  const [swap, setSwap] = useState<
    PaneSwap & { view: AgentView; depth: number }
  >({ view, depth, leaving: null, back: false });

  if (viewKey(swap.view) !== viewKey(view)) {
    setSwap({ view, depth, leaving: swap.view, back: depth < swap.depth });
  }

  useEffect(() => {
    if (swap.leaving === null) {
      return;
    }

    const timer = setTimeout(
      () => setSwap((was) => ({ ...was, leaving: null })),
      SWAP_MS,
    );
    return () => clearTimeout(timer);
  }, [swap.leaving]);

  return swap;
}
