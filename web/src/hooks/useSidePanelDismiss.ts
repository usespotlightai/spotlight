import { useCallback, useEffect, useRef } from 'react';

import { useDocumentListener } from '@/hooks/useDocumentListener';

const inPanel = (element: Element | null, slot: string): boolean =>
  Boolean(element?.closest(`[data-slot="${slot}"]`));

const focusLostOnClose = (slot: string): boolean => {
  const active = document.activeElement;
  return !active || active === document.body || inPanel(active, slot);
};

const ownsEscape = (
  target: EventTarget | null,
  opener: HTMLElement | null,
  slot: string,
): boolean =>
  !(target instanceof Element) ||
  target === document.body ||
  target === opener ||
  inPanel(target, slot);

type SidePanelDismiss = {
  remember: () => void;
  close: () => void;
};

export function useSidePanelDismiss(
  slot: string,
  open: boolean,
  onClose: () => void,
): SidePanelDismiss {
  const opener = useRef<HTMLElement | null>(null);

  const remember = useCallback(() => {
    const active = document.activeElement;
    if (active instanceof HTMLElement && active !== document.body) {
      opener.current = active;
    }
  }, []);

  const close = useCallback(() => {
    const back = opener.current;
    opener.current = null;
    if (back?.isConnected && focusLostOnClose(slot)) {
      back.focus();
    }
    onClose();
  }, [slot, onClose]);

  useDocumentListener(
    'keydown',
    (event) => {
      if (
        event.key === 'Escape' &&
        !event.defaultPrevented &&
        ownsEscape(event.target, opener.current, slot)
      ) {
        close();
      }
    },
    open,
  );

  return { remember, close };
}

export function useSelectedPanelDismiss(
  slot: string,
  selected: string | null,
  onClose: () => void,
): () => void {
  const { remember, close } = useSidePanelDismiss(
    slot,
    selected !== null,
    onClose,
  );

  useEffect(() => {
    if (selected !== null) {
      remember();
    }
  }, [selected, remember]);

  return close;
}
