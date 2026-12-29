import type { StationNamesPort } from '@insights/application/ports/station-names.port';
import type { StationView } from '@lines/application/contracts/line-view.contract';
import type { LinesPort } from '@lines/application/ports/lines.port';
import type { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';

export class LinesStationNames implements StationNamesPort {
  constructor(private readonly lines: LinesPort) {}

  async isDeleted(stationId: StationId): Promise<boolean> {
    return (await this.stationOf(stationId)) === null;
  }

  async nameOf(stationId: StationId): Promise<string | null> {
    return (await this.stationOf(stationId))?.name ?? null;
  }

  private async stationOf(stationId: StationId): Promise<StationView | null> {
    const line = await this.lines.findByStation(stationId);

    return line?.stations.find((each) => each.id === stationId.value) ?? null;
  }
}
