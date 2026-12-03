import type { StationVariant } from '@lines/domain/aggregates/station-variant.aggregate';
import type { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';

export interface StationVariantRepository {
  atStation(stationId: StationId): Promise<StationVariant | null>;

  // False when the station already runs another variant.
  add(variant: StationVariant): Promise<boolean>;

  remove(variant: StationVariant): Promise<void>;
}
