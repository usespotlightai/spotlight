export const STATION_RUN_COUNTS = Symbol('STATION_RUN_COUNTS');

export interface RunCountWindow {
  readonly from: Date;
  readonly to: Date;
}

export interface StationRunCountsPort {
  between(
    stationId: string,
    windows: readonly RunCountWindow[],
  ): Promise<readonly number[]>;
}
