import type { TeamDirectoryPort } from '@identity/application/ports/team-directory.port';
import type { LineResourceDto } from '@lines/application/dto/line-resource.dto';
import type { KeptWorkingCopyStoresPort } from '@lines/application/ports/kept-working-copy-stores.port';
import type { LineRecord } from '@lines/application/ports/line-resources.port';
import { LineProblems } from '@lines/application/rendering/line-problems';
import {
  deliversOf,
  maintenanceWarningOf,
} from '@lines/application/rendering/maintenance-delivery';
import type { Line } from '@lines/domain/aggregates/line.aggregate';
import type { LineRepository } from '@lines/domain/repositories/line.repository';
import type { ConfigurationProblem } from '@shared-kernel/domain/value-objects/configuration-problem.vo';
import { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import { TeamAddress } from '@shared-kernel/domain/value-objects/team-address.vo';
import type { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { WorkingCopyStoreName } from '@shared-kernel/domain/value-objects/working-copy-names.vo';

export class LineViews {
  constructor(
    private readonly teams: TeamDirectoryPort,
    private readonly stores: KeptWorkingCopyStoresPort,
    private readonly lines: LineRepository,
  ) {}

  async of(record: LineRecord): Promise<LineResourceDto | null> {
    const team = await this.teams.find(record.teamId);

    return team
      ? this.onTeam(
          record,
          team.key,
          await this.stores.keptIn(team.workspaceId),
          await this.lines.find(LineId.of(record.id)),
        )
      : null;
  }

  // The lines of these teams, by id, for the warnings that come from the line itself rather than its written definition.
  async linesOf(
    teamIds: readonly TeamId[],
  ): Promise<ReadonlyMap<string, Line>> {
    const lines = await Promise.all(
      teamIds.map((each) => this.lines.ofTeam(each)),
    );

    return new Map(lines.flat().map((each) => [each.id.value, each]));
  }

  onTeam(
    record: LineRecord,
    teamKey: string,
    kept: readonly WorkingCopyStoreName[],
    line: Line | null = null,
  ): LineResourceDto {
    return {
      id: record.id,
      version: record.version,
      address: TeamAddress.of(teamKey, record.key).toString(),
      teamId: record.teamId.value,
      key: record.key,
      definition: record.definition,
      warnings: [
        ...warningsOf(record, kept),
        ...maintenanceWarningsOf(record, line),
      ],
    };
  }
}

const maintenanceWarningsOf = (
  record: LineRecord,
  line: Line | null,
): readonly ConfigurationProblem[] => {
  const maintenance = line?.maintenanceInEffect;
  // Only a station that can never deliver warns on apply: passing tasks on to the station that opens the pull request is a usual layout.
  const warning =
    line && maintenance && deliversOf(maintenance) === 'never'
      ? maintenanceWarningOf(line.stations, maintenance)
      : null;

  return warning === null
    ? []
    : [LineProblems.maintenanceStation(record.key, warning)];
};

const warningsOf = (
  record: LineRecord,
  kept: readonly WorkingCopyStoreName[],
): readonly ConfigurationProblem[] => {
  const store = record.definition.workingCopies?.store;

  if (store === undefined) {
    return [];
  }

  const named = WorkingCopyStoreName.of(store);

  return kept.some((each) => each.equals(named))
    ? []
    : [LineProblems.noPoolKeepsStore(record.key, store)];
};
