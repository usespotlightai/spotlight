import { useEffect, useState } from 'react';

/**
 * Remembers the element that had focus when the component first rendered
 * (before an `autoFocus` field inside it took focus), and gives focus back to
 * it when the component goes away and focus would otherwise fall to the page.
 */
export function useReturnFocusOnUnmount(): void {
  const [opener] = useState(() =>
    document.activeElement instanceof HTMLElement &&
    document.activeElement !== document.body
      ? document.activeElement
      : null,
  );

  useEffect(
    () => () => {
      const active = document.activeElement;
      const lost = active === null || active === document.body;
      if (lost && opener?.isConnected) {
        opener.focus({ preventScroll: true });
      }
    },
    [opener],
  );
}
