import { QueryClientContext } from '@tanstack/react-query';
import {
  useCallback,
  useContext,
  useEffect,
  useState,
  useSyncExternalStore,
} from 'react';

import { stalledOnServer } from '@/lib/server-outage';

export const STILL_TRYING_AFTER_MS = 3000;

type StillTrying = {
  readonly shown: boolean;
  readonly retry: () => void;
};

const NOTHING_TO_WATCH = () => () => {};

// True once a page has waited a few seconds on a server it can't reach, so
// it can say so rather than show a skeleton the whole time (QA R6-32).
export function useStillTrying(): StillTrying {
  const client = useContext(QueryClientContext);
  const cache = client?.getQueryCache();
  const stalled = useSyncExternalStore(
    useCallback(
      (changed: () => void) =>
        cache ? cache.subscribe(changed) : NOTHING_TO_WATCH(),
      [cache],
    ),
    () => cache?.getAll().some(stalledOnServer) ?? false,
  );
  const [shown, setShown] = useState(false);

  if (!stalled && shown) {
    setShown(false);
  }

  useEffect(() => {
    if (!stalled) {
      return;
    }

    const timer = setTimeout(() => setShown(true), STILL_TRYING_AFTER_MS);
    return () => clearTimeout(timer);
  }, [stalled]);

  // A query waiting out its retry delay ignores a refetch, so stop it first.
  const retry = useCallback(() => {
    for (const { queryKey } of cache?.getAll().filter(stalledOnServer) ?? []) {
      void client
        ?.cancelQueries({ queryKey, exact: true })
        .then(() => client.refetchQueries({ queryKey, exact: true }));
    }
  }, [cache, client]);

  return { shown: stalled && shown, retry };
}
