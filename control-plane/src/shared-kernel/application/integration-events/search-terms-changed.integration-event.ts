export const SEARCH_TERMS_CHANGED = 'replays.search-terms-changed.v1';

// What a station's search request is decided on changed: a calibration was read, or a search or canary committed or freed part of a month. Scoped to a line, and to a station when only its own terms changed; a search's plan is known only by its workspace.
export type SearchTermsChangedIntegrationEvent = {
  readonly kind: typeof SEARCH_TERMS_CHANGED;
  readonly workspaceId: string;
  readonly lineId: string | null;
  readonly stationId: string | null;
};
