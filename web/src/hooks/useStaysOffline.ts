import { useEffect, useState } from 'react';

import { useOnline } from '@/hooks/useOnline';

const RESTORED_WITHIN_MS = 1000;

// Saved data can still appear just after the start, so this waits a moment.
export function useStaysOffline(): boolean {
  const online = useOnline();
  const [stays, setStays] = useState(false);

  useEffect(() => {
    if (online) {
      return;
    }

    const timer = setTimeout(() => setStays(true), RESTORED_WITHIN_MS);

    return () => {
      clearTimeout(timer);
      setStays(false);
    };
  }, [online]);

  return stays;
}
