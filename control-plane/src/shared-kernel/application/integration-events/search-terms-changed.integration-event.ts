export const SEARCH_TERMS_CHANGED = 'replays.search-terms-changed.v1';

// What a station's search request is decided on changed: a calibration was read, its replay set grew or shrank, or a search or canary committed or freed part of a month. Scoped to a line, and to a station when only its own terms changed; the line is null only for a search plan recorded before it was kept, and then the whole workspace is asked again.
export type SearchTermsChangedIntegrationEvent = {
  readonly kind: typeof SEARCH_TERMS_CHANGED;
  readonly workspaceId: string;
  readonly lineId: string | null;
  readonly stationId: string | null;
};
