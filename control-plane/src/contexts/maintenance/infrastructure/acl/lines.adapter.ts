import type { LineView } from '@lines/application/contracts/line-view.contract';
import type { LinesPort as LinesViewPort } from '@lines/application/ports/lines.port';
import type {
  LinesPort,
  MaintainedLine,
  MaintainedStation,
} from '@maintenance/application/ports/lines.port';
import { nonEmpty } from '@shared-kernel/domain/non-empty';
import { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

type StationView = LineView['stations'][number];

const maintainedStationOf = (
  line: LineView,
  station: StationView,
): MaintainedStation => {
  const delivery = line.maintenance.deliveries.find(
    (each) => each.station === station.key,
  );

  return {
    id: StationId.of(station.id),
    name: station.name,
    prompt: station.agentPrompt,
    delivers: delivery?.delivers ?? 'itself',
    deliveryNote: delivery?.note ?? null,
  };
};

const maintainedLineOf = (line: LineView): MaintainedLine => {
  const work = [...line.stations]
    .filter((each) => each.kind === 'work')
    .sort((a, b) => a.position - b.position);
  const stations = work.map((each) => maintainedStationOf(line, each));
  const files =
    line.maintenance.enabled && line.maintenance.file === 'automatic';
  const named = line.maintenance.station;
  const target = nonEmpty(named)
    ? work.find((each) => each.key === named)
    : undefined;

  return {
    id: LineId.of(line.id),
    workspaceId: WorkspaceId.of(line.workspaceId),
    teamId: TeamId.of(line.teamId),
    name: line.name,
    repositories: line.repositories.map((each) => each.repository),
    enabled: line.maintenance.enabled,
    files,
    searches: files && line.maintenance.search === 'automatic',
    maxOpen: line.maintenance.maxOpen,
    searchMaxOpen: line.maintenance.searchMaxOpen,
    needsStation: line.maintenance.needsStation,
    stationWarning: line.maintenance.warning,
    stationDelivers: line.maintenance.delivers,
    station: target ? maintainedStationOf(line, target) : null,
    stations,
    source: line.source && {
      repository: line.source.repository,
      path: line.source.path,
    },
  };
};

export class Lines implements LinesPort {
  constructor(private readonly lines: LinesViewPort) {}

  async line(lineId: LineId): Promise<MaintainedLine | null> {
    const line = await this.lines.find(lineId);

    return line ? maintainedLineOf(line) : null;
  }

  async all(): Promise<readonly MaintainedLine[]> {
    return (await this.lines.all()).map(maintainedLineOf);
  }

  async countOfTeam(teamId: TeamId): Promise<number> {
    return (await this.lines.ofTeam(teamId)).length;
  }
}
