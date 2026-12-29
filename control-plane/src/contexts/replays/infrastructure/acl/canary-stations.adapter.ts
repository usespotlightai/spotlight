import type { LinesPort } from '@lines/application/ports/lines.port';
import type { StationVariantsPort } from '@lines/application/ports/station-variants.port';
import type {
  CanarySettings,
  CanaryStationsPort,
  CanaryVariant,
  CanaryVariantOpened,
} from '@replays/application/ports/canary-stations.port';
import type { CanaryId } from '@replays/domain/value-objects/canary-id.vo';
import { canaryPassOf } from '@replays/domain/value-objects/canary-state';
import type { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import type { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';

export class LinesCanaryStations implements CanaryStationsPort {
  constructor(
    private readonly lines: LinesPort,
    private readonly variants: StationVariantsPort,
  ) {}

  async settingsOf(lineId: LineId): Promise<CanarySettings | null> {
    const line = await this.lines.find(lineId);
    const canary = line?.maintenance.canary;

    return canary
      ? {
          enabled: canary.enabled,
          share: canary.share,
          windowMilliseconds: canary.windowMilliseconds,
          margin: canary.margin,
          harmMargin: canary.harmMargin,
          onPass: canaryPassOf(canary.onPass),
        }
      : null;
  }

  async open(variant: CanaryVariant): Promise<CanaryVariantOpened> {
    const opened = await this.variants.open({
      id: variant.canaryId.value,
      workspaceId: variant.workspaceId,
      lineId: variant.lineId,
      stationId: variant.stationId,
      block: variant.block,
      share: variant.share,
      endsAt: variant.endsAt,
    });

    if (opened.outcome === 'opened') {
      return opened;
    }

    return opened.reason === 'station-has-variant'
      ? { outcome: 'taken' }
      : {
          outcome: 'refused',
          reason: [
            opened.reason,
            ...opened.problems.map((each) => each.reason),
          ].join(': '),
        };
  }

  close(stationId: StationId, canaryId: CanaryId): Promise<void> {
    return this.variants.close(stationId, canaryId.value);
  }
}
