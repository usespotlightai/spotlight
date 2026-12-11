import type { LinesPort as LinesViewPort } from '@lines/application/ports/lines.port';
import type {
  StationIcon,
  StationIconsPort,
} from '@maintenance/application/ports/station-icons.port';
import type { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';

export class StationIcons implements StationIconsPort {
  constructor(private readonly lines: LinesViewPort) {}

  async ofLines(
    lineIds: readonly LineId[],
  ): Promise<ReadonlyMap<string, StationIcon>> {
    const lines = await Promise.all(
      lineIds.map((lineId) => this.lines.find(lineId)),
    );

    return new Map(
      lines.flatMap((line) =>
        line === null
          ? []
          : line.stations.map(
              (station) =>
                [
                  station.id,
                  {
                    position: station.position,
                    count: line.stations.length,
                    color: station.color,
                  },
                ] as const,
            ),
      ),
    );
  }
}
