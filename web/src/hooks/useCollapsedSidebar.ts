import {
  type PointerEvent as ReactPointerEvent,
  type RefObject,
  useCallback,
  useEffect,
  useReducer,
  useRef,
} from 'react';

import { useSettling } from '@/hooks/useSettling';
import { useStoredState } from '@/hooks/useStoredState';
import {
  floats,
  PEEK_DOCKED,
  peekIn,
  shownOver,
  sidebarPeekIn,
  type SidebarPeekEvent,
} from '@/lib/sidebar-peek-machine';

const SIDEBAR_COLLAPSED_KEY = 'spotlight.sidebar-collapsed';

const PEEK_LEAVE_DELAY_MS = 300;

const PEEK_INTENT_DELAY_MS = 75;

const PEEK_ARMS_PAST_PX = 24;

type Box = { left: number; top: number; width: number; height: number };

const inside = (box: Box, { clientX, clientY }: PointerEvent) =>
  clientX >= box.left &&
  clientX <= box.left + box.width &&
  clientY >= box.top &&
  clientY <= box.top + box.height;

const layoutBox = (element: HTMLElement): Box => ({
  left: element.offsetLeft,
  top: element.offsetTop,
  width: element.offsetWidth,
  height: element.offsetHeight,
});

export const useSidebarCollapsedSetting = (): boolean =>
  useStoredState(SIDEBAR_COLLAPSED_KEY, 'false')[0] === 'true';

type CollapsedSidebarResult = {
  collapsed: boolean;
  peeking: boolean;
  floating: boolean;
  pinned: boolean;
  docking: boolean;
  toggling: boolean;
  unpeek: () => void;
  pin: () => void;
  setCollapsed: (next: boolean) => void;
  peekIntent: {
    onPointerEnter: (event: ReactPointerEvent) => void;
    onPointerLeave: () => void;
  };
};

export function useCollapsedSidebar(
  paneRef: RefObject<HTMLElement | null>,
  triggerRef: RefObject<HTMLElement | null>,
  narrow = false,
): CollapsedSidebarResult {
  const [stored, store] = useStoredState(SIDEBAR_COLLAPSED_KEY, 'false');
  const collapsed = stored === 'true' || narrow;
  const [held, dispatch] = useReducer(sidebarPeekIn, {
    narrow,
    peek: PEEK_DOCKED,
  });
  const peek = peekIn(held, narrow);
  const peeking = shownOver(peek);
  const pinned = peek.state === 'pinned';
  const floating = floats(peek);
  const width = useRef(narrow);

  useEffect(() => {
    width.current = narrow;
  });

  const send = useCallback(
    (event: SidebarPeekEvent) => dispatch({ narrow: width.current, event }),
    [],
  );

  useEffect(() => {
    dispatch({ narrow, event: { type: 'docked' } });
  }, [narrow]);
  const [docking, setDocking] = useSettling<true>();
  const [toggling, setToggling] = useSettling<true>();
  const [, settleLeaving] = useSettling<true>(() => send({ type: 'settled' }));
  const intent = useRef<ReturnType<typeof setTimeout>>(undefined);
  const armed = useRef(true);

  const unpeek = useCallback(() => {
    armed.current = false;
    send({ type: 'unpeeked' });
    settleLeaving(true);
  }, [send, settleLeaving]);

  useEffect(() => () => clearTimeout(intent.current), [collapsed]);

  useEffect(() => {
    if (!collapsed || peeking) {
      return;
    }

    const moved = (event: PointerEvent) => {
      const trigger = triggerRef.current;
      armed.current =
        armed.current ||
        (event.clientX > PEEK_ARMS_PAST_PX &&
          !(trigger && inside(trigger.getBoundingClientRect(), event)));
    };
    document.addEventListener('pointermove', moved);

    return () => document.removeEventListener('pointermove', moved);
  }, [collapsed, peeking, triggerRef]);

  useEffect(() => {
    if (!collapsed || !peeking) {
      return;
    }

    const escaped = (event: KeyboardEvent) => {
      if (
        event.key === 'Escape' &&
        !event.defaultPrevented &&
        !paneRef.current?.querySelector('[data-popup-open]')
      ) {
        unpeek();
      }
    };
    document.addEventListener('keydown', escaped);

    if (pinned) {
      const pane = paneRef.current;
      const followed = (event: MouseEvent) => {
        if (
          event.target instanceof Element &&
          event.target.closest('a[href]')
        ) {
          unpeek();
        }
      };
      pane?.addEventListener('click', followed);

      return () => {
        document.removeEventListener('keydown', escaped);
        pane?.removeEventListener('click', followed);
      };
    }

    let timer: ReturnType<typeof setTimeout> | undefined;
    const leaveSoon = () => {
      if (timer === undefined) {
        timer = setTimeout(unpeek, PEEK_LEAVE_DELAY_MS);
      }
    };
    const moved = (event: PointerEvent) => {
      const pane = paneRef.current;
      const trigger = triggerRef.current;
      const held =
        !pane ||
        inside(layoutBox(pane), event) ||
        (trigger !== null && inside(trigger.getBoundingClientRect(), event)) ||
        pane.querySelector('[data-popup-open], :focus-visible') !== null;

      if (held) {
        clearTimeout(timer);
        timer = undefined;
      } else {
        leaveSoon();
      }
    };
    const left = (event: PointerEvent) => {
      if (event.relatedTarget === null) {
        leaveSoon();
      }
    };
    document.addEventListener('pointermove', moved);
    document.addEventListener('pointerout', left);

    return () => {
      clearTimeout(timer);
      document.removeEventListener('pointermove', moved);
      document.removeEventListener('pointerout', left);
      document.removeEventListener('keydown', escaped);
    };
  }, [collapsed, peeking, pinned, paneRef, triggerRef, unpeek]);

  const showOver = () => {
    settleLeaving(null);
    send({ type: 'peeked' });
  };

  return {
    collapsed,
    peeking: collapsed && peeking,
    floating: collapsed && floating,
    pinned: collapsed && peeking && pinned,
    docking: docking !== null,
    toggling: toggling !== null,
    unpeek,
    pin: () => {
      settleLeaving(null);
      send({ type: 'pinned' });
    },
    setCollapsed: (next: boolean) => {
      if (next) {
        armed.current = false;
      } else if (floating) {
        setDocking(true);
      }
      setToggling(true);
      store(String(next));
      send({ type: 'docked' });
      settleLeaving(null);
    },
    peekIntent: {
      onPointerEnter: (event: ReactPointerEvent) => {
        clearTimeout(intent.current);
        if (collapsed && armed.current && event.buttons === 0) {
          intent.current = setTimeout(showOver, PEEK_INTENT_DELAY_MS);
        }
      },
      onPointerLeave: () => {
        clearTimeout(intent.current);
        armed.current = true;
      },
    },
  };
}
