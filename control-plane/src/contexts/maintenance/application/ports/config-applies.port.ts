import type { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';

export const CONFIG_APPLIES = Symbol('MAINTENANCE_CONFIG_APPLIES');

/** When a commit of a line's config was applied to a station. */
export interface ConfigAppliesPort {
  /** The first apply after `after`, up to `upTo`. */
  firstAppliedAt(
    stationId: StationId,
    after: Date,
    upTo: Date,
  ): Promise<Date | null>;
}
