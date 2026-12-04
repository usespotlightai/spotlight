import type { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import type { RunnerPlacement } from '@shared-kernel/domain/value-objects/runner-placement.vo';
import type { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import type { LineMapsPort } from '@work/application/ports/line-maps.port';
import type { StationPlacementsPort } from '@work/application/ports/station-placements.port';

export class StationPlacements implements StationPlacementsPort {
  constructor(private readonly lines: LineMapsPort) {}

  async placementOf(
    lineId: LineId,
    stationId: StationId,
  ): Promise<RunnerPlacement | null> {
    const line = await this.lines.find(lineId);

    return line?.stationAt(stationId) ? line.placementOf(stationId) : null;
  }
}
