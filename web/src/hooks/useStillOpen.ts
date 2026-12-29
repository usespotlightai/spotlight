import { useCallback, useEffect, useRef } from 'react';

export function useStillOpen(): () => boolean {
  const open = useRef(true);

  useEffect(() => {
    open.current = true;

    return () => {
      open.current = false;
    };
  }, []);

  return useCallback(() => open.current, []);
}
