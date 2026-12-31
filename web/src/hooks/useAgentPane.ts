import { type RefObject, useCallback, useLayoutEffect, useRef } from 'react';
import { useSearchParams } from 'react-router';

import { useDelayedValue } from '@/hooks/useDelayedValue';
import { useDocumentListener } from '@/hooks/useDocumentListener';
import { useSelectedPanelDismiss } from '@/hooks/useSidePanelDismiss';
import { useStoredState } from '@/hooks/useStoredState';
import {
  AGENT_PANE_SLOT,
  type AgentView,
  DETAILS_VIEW,
  NEW_THREAD,
  openedView,
  viewKey,
  viewOf,
} from '@/lib/agent-view';

export const DETAILS_COLLAPSED_KEY = 'spotlight.agent-details-collapsed';

const ABOUT = 'about';

const OPENED = ['notebook', 'thread', 'artifact', 'goal'] as const;

const LEAVES_MS = 240;

const NEW_THREAD_KEY = viewKey(openedView('thread', NEW_THREAD));

type AgentPane = {
  panelRef: RefObject<HTMLElement | null>;
  toggleRef: RefObject<HTMLButtonElement | null>;
  // What the panel holds, each opened from the one before. The last is on show.
  views: readonly AgentView[];
  shown: boolean;
  shownBeside: boolean;
  shownOver: boolean;
  back: () => void;
  toggle: () => void;
};

/**
 * What the panel of an agent's page shows, held in the address. Whether the
 * details rest beside the conversation is remembered instead.
 */
export function useAgentPane(
  narrow: boolean,
  knows: (view: AgentView) => boolean,
): AgentPane {
  const [search, setSearch] = useSearchParams();
  const [stored, store] = useStoredState(DETAILS_COLLAPSED_KEY, 'false');
  const panelRef = useRef<HTMLElement | null>(null);
  const toggleRef = useRef<HTMLButtonElement | null>(null);

  const opened = OPENED.flatMap((kind): AgentView[] => {
    const id = search.get(kind);
    const view = id === null ? null : openedView(kind, id);
    return view && knows(view) ? [view] : [];
  });
  const shownBeside = opened.length > 0 || stored !== 'true';
  const shownOver = opened.length > 0 || search.has(ABOUT);
  const shown = narrow ? shownOver : shownBeside;
  const resting = narrow ? search.has(ABOUT) : stored !== 'true';
  const views = [...(resting ? [DETAILS_VIEW] : []), ...opened];
  const top = views.at(-1);
  // What was on show stays in the panel until the panel is gone.
  const kept = useDelayedValue(
    top ? views.map(viewKey).join('\n') : null,
    LEAVES_MS,
  );

  const goBack = useCallback(
    () =>
      setSearch(
        (was) => {
          const next = new URLSearchParams(was);
          const closes = [...OPENED].reverse().find((kind) => next.has(kind));
          next.delete(closes ?? ABOUT);
          return next;
        },
        { replace: true },
      ),
    [setSearch],
  );
  const dismissible = opened.length > 0 || (narrow && resting);
  const back = useSelectedPanelDismiss(
    AGENT_PANE_SLOT,
    dismissible && top ? viewKey(top) : null,
    goBack,
  );

  useViewFocus({
    panelRef,
    toggleRef,
    view: top ? viewKey(top) : null,
    depth: views.length,
  });

  return {
    panelRef,
    toggleRef,
    views: kept?.split('\n').map(viewOf) ?? [DETAILS_VIEW],
    shown,
    shownBeside,
    shownOver,
    back,
    toggle: () => {
      if (!narrow) {
        store(String(shown));
      }

      if (shown) {
        setSearch({}, { replace: true });
      } else if (narrow) {
        setSearch({ [ABOUT]: '' });
      }
    },
  };
}

type ViewFocus = {
  panelRef: RefObject<HTMLElement | null>;
  toggleRef: RefObject<HTMLButtonElement | null>;
  view: string | null;
  depth: number;
};

/** Moves the focus along with what the panel shows, and back to what opened it. */
function useViewFocus({ panelRef, toggleRef, view, depth }: ViewFocus) {
  const before = useRef({ view, depth });
  const openers = useRef(new Map<string, HTMLElement>());
  const left = useRef<EventTarget | null>(null);

  useDocumentListener('focusin', (event) => {
    left.current = event.relatedTarget;
  });

  // Before the browser paints, since it takes the focus from what is hidden.
  useLayoutEffect(() => {
    const was = before.current;
    before.current = { view, depth };

    if (was.view === view) {
      return;
    }

    const active = document.activeElement;
    const inPanel = panelRef.current?.contains(active) ?? false;

    if (view !== null && depth >= was.depth) {
      const shown = panelRef.current?.querySelector('[data-current]');
      // A reply that was not sent takes the focus as soon as its thread is there.
      const opener = shown?.contains(active) ? left.current : active;

      // Its message box takes the focus, and so does the one of the thread that it becomes.
      const begun =
        was.view === NEW_THREAD_KEY
          ? openers.current.get(NEW_THREAD_KEY)
          : undefined;

      if (begun) {
        openers.current.set(view, begun);
        return;
      }

      if (opener instanceof HTMLElement && opener !== document.body) {
        openers.current.set(view, opener);
      }

      if (view === NEW_THREAD_KEY) {
        return;
      }

      if (opener instanceof Node && panelRef.current?.contains(opener)) {
        shown?.querySelector('button')?.focus();
      } else if (opener !== active && opener instanceof HTMLElement) {
        opener.focus();
      }

      return;
    }

    const opener = was.view === null ? null : openers.current.get(was.view);

    if (inPanel || (opener && active === document.body)) {
      opener?.focus();

      if (!opener || document.activeElement !== opener) {
        toggleRef.current?.focus();
      }
    }
  }, [view, depth, panelRef, toggleRef]);
}
