export const SEARCH_SETTLED = 'replays.search-settled.v1';

// A search came to its result: it picked a candidate, picked none, or stopped before a result. A context that asked for a candidate reads where its ask is through the published port.
export type SearchSettledIntegrationEvent = {
  readonly kind: typeof SEARCH_SETTLED;
  readonly searchId: string;
  readonly workspaceId: string;
};
