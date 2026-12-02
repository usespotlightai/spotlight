import { useEffect } from 'react';
import { useSearchParams } from 'react-router';

import { useStoredState } from '@/hooks/useStoredState';
import {
  ALL_RUNS,
  asRunFilter,
  RUN_FILTER_PARAM,
  type RunFilter,
} from '@/lib/run';

const FILTER_KEY = 'spotlight.run-filter';

export function useRunFilter(): [RunFilter, (next: RunFilter) => void] {
  const [params, setParams] = useSearchParams();
  const [stored, store] = useStoredState(FILTER_KEY, ALL_RUNS);
  const filter = asRunFilter(params.get(RUN_FILTER_PARAM) ?? stored);

  useEffect(() => {
    store(filter);
  }, [filter, store]);

  return [
    filter,
    (next) => {
      setParams(
        (current) => {
          const changed = new URLSearchParams(current);
          changed.set(RUN_FILTER_PARAM, next);
          return changed;
        },
        { replace: true },
      );
    },
  ];
}
