import {
  type QueryKey,
  skipToken,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query';

import type { PagedList } from '@/hooks/api/usePagedList';
import { liveStaleTime, useLivePoll } from '@/lib/live';
import {
  itemsOf,
  type ListRecords,
  readOlder,
  readSynced,
  type SyncedList,
} from '@/lib/synced-list';

type SyncedListOptions<T> = {
  readonly queryKey: QueryKey;
  readonly enabled: boolean;
  readonly pollMs: number;
  readonly list: SyncedList<T>;
};

export function useSyncedList<T>({
  queryKey,
  enabled,
  pollMs,
  list,
}: SyncedListOptions<T>): PagedList<T> {
  const queryClient = useQueryClient();
  const livePollMs = useLivePoll(pollMs);
  const items = useQuery({
    queryKey,
    enabled,
    refetchInterval: livePollMs,
    staleTime: liveStaleTime,
    queryFn: ({ signal }) => readSynced(queryClient, list, signal),
  });
  const { data: available = false } = useQuery({
    queryKey: list.recordsKey,
    queryFn: skipToken,
    select: (records: ListRecords<T>) => records.next !== null,
  });
  const older = useQuery({
    queryKey: [...queryKey, 'older'],
    enabled: false,
    retry: false,
    networkMode: 'always',
    meta: { persist: false },
    queryFn: async ({ signal }) => {
      const records = await readOlder(queryClient, list, signal);

      if (records !== undefined) {
        queryClient.setQueryData(queryKey, itemsOf(list, records));
      }

      return true;
    },
  });

  return {
    data: items.data,
    isPending: items.isPending,
    isFetching: items.isFetching,
    errorUpdateCount: items.errorUpdateCount,
    refetch: items.refetch,
    more: {
      available,
      loading: older.isFetching,
      failed: older.isError,
      load: () => void older.refetch({ cancelRefetch: false }),
    },
  };
}
