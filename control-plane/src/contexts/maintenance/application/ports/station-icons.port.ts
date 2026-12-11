import type { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';

export const STATION_ICONS = Symbol('MAINTENANCE_STATION_ICONS');

export interface StationIcon {
  readonly position: number;
  readonly count: number;
  readonly color: string;
}

export interface StationIconsPort {
  // By station id, for every station of these lines that still exist.
  ofLines(
    lineIds: readonly LineId[],
  ): Promise<ReadonlyMap<string, StationIcon>>;
}
