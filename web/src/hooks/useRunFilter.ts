import { useSearchParams } from 'react-router';

import { useStoredState } from '@/hooks/useStoredState';
import {
  ALL_RUNS,
  asRunFilter,
  RUN_FILTER_PARAM,
  type RunFilter,
} from '@/lib/run';

const FILTER_KEY = 'spotlight.run-filter';

// The filter is in the address, as the other filters are, so a link or a
// reload keeps it (QA R6-49). The last one chosen is kept for a visit without
// one.
export function useRunFilter(): [RunFilter, (next: RunFilter) => void] {
  const [params, setParams] = useSearchParams();
  const [stored, store] = useStoredState(FILTER_KEY, ALL_RUNS);
  const filter = asRunFilter(params.get(RUN_FILTER_PARAM) ?? stored);

  return [
    filter,
    (next) => {
      store(next);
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
