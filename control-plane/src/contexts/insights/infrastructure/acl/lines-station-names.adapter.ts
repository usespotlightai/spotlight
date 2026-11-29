import type { StationNamesPort } from '@insights/application/ports/station-names.port';
import type { LinesPort } from '@lines/application/ports/lines.port';
import type { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';

export class LinesStationNames implements StationNamesPort {
  constructor(private readonly lines: LinesPort) {}

  async nameOf(stationId: StationId): Promise<string | null> {
    const line = await this.lines.findByStation(stationId);

    return (
      line?.stations.find((each) => each.id === stationId.value)?.name ?? null
    );
  }
}
