export const STATION_CONFIG_RUNS = Symbol('STATION_CONFIG_RUNS');

interface StationConfigRunCost {
  readonly amount: number;
  readonly currency: string;
}

export interface StationConfigRuns {
  readonly onConfig: number;
  readonly onOtherConfigs: number;
  // What the latest runs on the config priced in the currency cost, newest first.
  readonly latestCosts: readonly StationConfigRunCost[];
}

export interface StationConfigRunsPort {
  // The station's task runs that ran and count for it, on the config and on any other known one.
  of(
    place: {
      readonly workspaceId: string;
      readonly teamId: string;
      readonly stationId: string;
    },
    fingerprint: string,
    priced: { readonly currency: string; readonly latest: number },
  ): Promise<StationConfigRuns>;
}
