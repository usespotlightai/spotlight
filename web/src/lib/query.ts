export type Loadable = {
  data: unknown;
  isPending: boolean;
  errorUpdateCount: number;
};

export const loading = (query: Loadable): boolean =>
  query.isPending && query.errorUpdateCount === 0;

export const failed = (query: Loadable): boolean =>
  query.data === undefined && query.errorUpdateCount > 0;

type Fetched = {
  readonly isFetching: boolean;
  readonly isFetchedAfterMount: boolean;
};

/** Whether the page shows what an earlier visit left while the answer of this one is on its way. */
export const catchingUp = (query: Fetched): boolean =>
  query.isFetching && !query.isFetchedAfterMount;

type KeyedQuery = { readonly queryKey: readonly unknown[] };

export const keepTeamPeriod =
  (teamId: string | undefined) =>
  <T>(previous: T | undefined, query: KeyedQuery | undefined): T | undefined =>
    query?.queryKey[2] === (teamId ?? null) ? previous : undefined;
