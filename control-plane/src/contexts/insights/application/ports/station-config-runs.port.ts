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
  // When the newest of those ended; null without any.
  readonly newestEndedAt: Date | null;
}

export interface StationConfigRunsPort {
  // The station's task runs that ran and count for it, on the agent config (the config without its judge) and on any other known one; a run recorded before agent configs were kept counts by its whole config.
  of(
    place: {
      readonly workspaceId: string;
      readonly teamId: string;
      readonly stationId: string;
    },
    config: { readonly fingerprint: string; readonly agentFingerprint: string },
    priced: { readonly currency: string; readonly latest: number },
  ): Promise<StationConfigRuns>;
}
