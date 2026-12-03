import type { StationVariantsPort as LinesStationVariantsPort } from '@lines/application/ports/station-variants.port';
import type { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import type {
  RunningVariant,
  StationVariantsPort,
} from '@work/application/ports/station-variants.port';

export class LinesStationVariants implements StationVariantsPort {
  constructor(private readonly variants: LinesStationVariantsPort) {}

  async at(stationId: StationId): Promise<RunningVariant | null> {
    const variant = await this.variants.at(stationId);

    return variant
      ? {
          id: variant.id,
          block: variant.block,
          share: variant.share,
          openedAt: variant.openedAt,
        }
      : null;
  }
}
