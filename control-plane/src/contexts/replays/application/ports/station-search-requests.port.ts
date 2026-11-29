export const STATION_SEARCH_REQUESTS = Symbol('STATION_SEARCH_REQUESTS');

export interface StationSearchRequest {
  readonly workspaceId: string;
  readonly teamId: string;
  readonly lineId: string;
  readonly stationId: string;
  readonly requester: string;
  readonly name: string;
  readonly hypothesis: string;
}

export type StationSearchRequestOutcome =
  | { readonly outcome: 'started' | 'joined' }
  | { readonly outcome: 'refused'; readonly reason: string };

export interface StationSearchRequestsPort {
  request(request: StationSearchRequest): Promise<StationSearchRequestOutcome>;
}
