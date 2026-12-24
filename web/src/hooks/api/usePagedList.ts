import { type QueryKey, useInfiniteQuery } from '@tanstack/react-query';
import { useEffect } from 'react';

export type Page<T> = {
  readonly items: readonly T[];
  readonly next: string | null;
};

type PagedListOptions<T> = {
  readonly queryKey: QueryKey;
  readonly enabled: boolean;
  readonly fetchPage: (before: string | undefined) => Promise<Page<T>>;
  readonly keyOf: (item: NoInfer<T>) => string;
};

export type PagedList<T> = {
  readonly data: T[] | undefined;
  readonly isPending: boolean;
  readonly isFetching: boolean;
  readonly errorUpdateCount: number;
  readonly refetch: () => Promise<unknown>;
  readonly more: {
    readonly available: boolean;
    readonly loading: boolean;
    readonly failed: boolean;
    readonly load: () => void;
  };
};

const distinct = <T>(items: readonly T[], keyOf: (item: T) => string): T[] => {
  const seen = new Set<string>();

  return items.filter((item) => {
    const key = keyOf(item);

    if (seen.has(key)) {
      return false;
    }

    seen.add(key);
    return true;
  });
};

export function usePagedList<T>({
  queryKey,
  enabled,
  fetchPage,
  keyOf,
}: PagedListOptions<T>): PagedList<T> {
  const list = useInfiniteQuery({
    queryKey,
    enabled,
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam }) => fetchPage(pageParam),
    getNextPageParam: (last) => last.next ?? undefined,
  });

  const data = list.data
    ? distinct(
        list.data.pages.flatMap((page) => page.items),
        keyOf,
      )
    : undefined;

  return {
    data,
    isPending: list.isPending,
    isFetching: list.isFetching,
    errorUpdateCount: list.errorUpdateCount,
    refetch: list.refetch,
    more: {
      available: list.hasNextPage,
      loading: list.isFetchingNextPage,
      failed: list.isFetchNextPageError,
      load: () => void list.fetchNextPage({ cancelRefetch: false }),
    },
  };
}

export function useReadEveryPage(
  list: PagedList<unknown>,
  when: boolean,
): boolean {
  const { available, loading, failed, load } = list.more;
  const reading = when && available && !failed;

  useEffect(() => {
    if (reading && !loading) {
      load();
    }
  }, [reading, loading, load]);

  return reading;
}
