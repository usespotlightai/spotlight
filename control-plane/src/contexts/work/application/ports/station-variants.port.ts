import type { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';

export const STATION_VARIANTS = Symbol('WORK_STATION_VARIANTS');

export interface RunningVariant {
  readonly id: string;
  readonly block: unknown;
  readonly share: number;
  readonly openedAt: Date;
}

export interface StationVariantsPort {
  at(stationId: StationId): Promise<RunningVariant | null>;
}
