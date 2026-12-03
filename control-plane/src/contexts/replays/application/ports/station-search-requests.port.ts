export const STATION_SEARCH_REQUESTS = Symbol('STATION_SEARCH_REQUESTS');

export interface StationSearchRequest {
  readonly workspaceId: string;
  readonly teamId: string;
  readonly lineId: string;
  readonly stationId: string;
  // Null when Spotlight asks by itself, for a pattern it found.
  readonly requester: string | null;
  readonly name: string;
  readonly hypothesis: string;
}

export type StationSearchRequestOutcome =
  | { readonly outcome: 'started' | 'joined' }
  | { readonly outcome: 'refused'; readonly reason: string };

// A candidate asked for by name at a station, as in a station search request.
export interface StationSearchAsk {
  readonly workspaceId: string;
  readonly stationId: string;
  readonly name: string;
}

// Where the newest search that took the asked candidate is: still searching or picking, proposed a config change, or ended without one, and why. Gone when no search holds the candidate.
export type StationSearchProgress =
  | { readonly state: 'searching' | 'proposed' | 'gone' }
  | { readonly state: 'ended'; readonly reason: string };

// Candidates asked for by name at a station whose asker no longer waits for them.
export interface StationSearchWithdrawal {
  readonly workspaceId: string;
  readonly stationId: string;
  readonly names: readonly string[];
}

export interface StationSearchRequestsPort {
  request(request: StationSearchRequest): Promise<StationSearchRequestOutcome>;
  progress(ask: StationSearchAsk): Promise<StationSearchProgress>;
  // Stops the active search at the station when it searches only for these candidates.
  withdraw(withdrawal: StationSearchWithdrawal): Promise<void>;
}
