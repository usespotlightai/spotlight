import type { CanaryTermsPort } from '@lines/application/ports/canary-terms.port';
import type { LinesPort } from '@lines/application/ports/lines.port';
import type {
  StationVariantOpened,
  StationVariantOpening,
  StationVariantView,
  StationVariantsPort,
} from '@lines/application/ports/station-variants.port';
import { StationVariant } from '@lines/domain/aggregates/station-variant.aggregate';
import type { StationVariantRepository } from '@lines/domain/repositories/station-variant.repository';
import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import { isJsonObject } from '@shared-kernel/domain/json-value';
import type { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { StationKey } from '@shared-kernel/domain/value-objects/station-key.vo';

const refused = (
  reason: Exclude<StationVariantOpened, { outcome: 'opened' }>['reason'],
): StationVariantOpened => ({ outcome: 'refused', reason, problems: [] });

export class StationVariants implements StationVariantsPort {
  constructor(
    private readonly variants: StationVariantRepository,
    private readonly lines: LinesPort,
    private readonly clock: ClockPort,
    private readonly canaryTerms: CanaryTermsPort,
  ) {}

  async at(stationId: StationId): Promise<StationVariantView | null> {
    const variant = await this.variants.atStation(stationId);
    const line = variant ? await this.lines.findByStation(stationId) : null;

    return variant &&
      line &&
      variant.runsOn(
        { id: line.id, canaryOn: line.maintenance.canary.enabled },
        this.clock.now(),
      )
      ? {
          id: variant.id,
          lineId: variant.lineId.value,
          stationId: variant.stationId.value,
          block: variant.block,
          share: variant.share,
          openedAt: variant.openedAt,
          endsAt: variant.endsAt,
        }
      : null;
  }

  async open(opening: StationVariantOpening): Promise<StationVariantOpened> {
    const line = await this.lines.find(opening.lineId);
    const station = line?.stations.find(
      (each) => each.id === opening.stationId.value,
    );

    if (!line || !station || line.workspaceId !== opening.workspaceId.value) {
      return refused('no-station');
    }
    if (!line.maintenance.canary.enabled) {
      return refused('canary-off');
    }

    const now = this.clock.now();
    const { share } = this.canaryTerms.terms();

    if (
      !StationVariant.takesShare(opening.share, share) ||
      opening.endsAt.getTime() <= now.getTime()
    ) {
      return refused('invalid-terms');
    }
    if (
      opening.endsAt.getTime() - now.getTime() >
      line.maintenance.canary.windowMilliseconds
    ) {
      return refused('longer-than-window');
    }

    const known = await this.variants.atStation(opening.stationId);

    if (known?.runsAt(now)) {
      return known.id === opening.id
        ? { outcome: 'opened' }
        : refused('station-has-variant');
    }
    if (!isJsonObject(opening.block)) {
      return refused('invalid-block');
    }

    const preview = await this.lines.preview({
      lineId: opening.lineId,
      stationKey: StationKey.of(station.key),
      block: opening.block,
    });

    if (!preview.ok) {
      return {
        outcome: 'refused',
        reason: 'invalid-block',
        problems: preview.problems,
      };
    }
    const added = await this.variants.add(
      StationVariant.open(
        {
          id: opening.id,
          workspaceId: opening.workspaceId,
          lineId: opening.lineId,
          stationId: opening.stationId,
          block: opening.block,
          share: opening.share,
          openedAt: now,
          endsAt: opening.endsAt,
        },
        share,
      ),
    );

    return added ? { outcome: 'opened' } : refused('station-has-variant');
  }

  async close(stationId: StationId, variantId: string): Promise<void> {
    const known = await this.variants.atStation(stationId);

    if (known?.id === variantId) {
      await this.variants.remove(known);
    }
  }
}
