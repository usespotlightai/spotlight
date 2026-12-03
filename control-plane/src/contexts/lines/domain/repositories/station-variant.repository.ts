import type { StationVariant } from '@lines/domain/aggregates/station-variant.aggregate';
import type { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';

export interface StationVariantRepository {
  atStation(stationId: StationId): Promise<StationVariant | null>;

  // Takes the place of a variant of the station that ended; false when the station still runs another.
  add(variant: StationVariant): Promise<boolean>;

  remove(variant: StationVariant): Promise<void>;
}
