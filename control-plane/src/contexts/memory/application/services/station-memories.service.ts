import type { StandingMemoriesPort } from '@memory/application/ports/standing-memories.port';
import type { PlannedMemoryReader } from '@memory/application/services/planned-memory-reader.service';
import type { ConfigurationProblem } from '@shared-kernel/domain/value-objects/configuration-problem.vo';
import { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import type { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import type {
  PlannedMemorySet,
  StationMemoriesPort,
  StationMemory,
} from '@work/application/ports/station-memories.port';

export class StationMemories implements StationMemoriesPort {
  constructor(
    private readonly standing: StandingMemoriesPort,
    private readonly planned: PlannedMemoryReader,
  ) {}

  problemsIn(
    planned: readonly PlannedMemorySet[],
  ): readonly ConfigurationProblem[] {
    return this.planned.problemsIn(planned);
  }

  async standingAt(
    place: {
      readonly teamId: TeamId;
      readonly workspaceId: WorkspaceId;
      readonly lineId: string;
      readonly stationId: string;
    },
    planned: readonly PlannedMemorySet[],
  ): Promise<readonly StationMemory[]> {
    const lineId = LineId.of(place.lineId);
    const stationId = StationId.of(place.stationId);
    const plan = await this.planned.of(
      {
        teamId: place.teamId,
        workspaceId: place.workspaceId,
        standingFrom: null,
      },
      planned,
    );

    return plan
      .over(await this.standing.atStation(place.teamId, lineId, stationId))
      .filter(
        (each) =>
          (each.scope.lineId === null || each.scope.lineId.equals(lineId)) &&
          (each.scope.stationId === null ||
            each.scope.stationId.equals(stationId)),
      )
      .map((each) => ({ key: each.key.value, digest: each.digest }))
      .sort((one, other) => one.key.localeCompare(other.key));
  }
}
