import { useEffect, useState } from 'react';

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
