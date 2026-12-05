import type { TeamDirectoryPort } from '@identity/application/ports/team-directory.port';
import type { LineResourceDto } from '@lines/application/dto/line-resource.dto';
import type { KeptWorkingCopyStoresPort } from '@lines/application/ports/kept-working-copy-stores.port';
import type { LineRecord } from '@lines/application/ports/line-resources.port';
import { LineProblems } from '@lines/application/rendering/line-problems';
import type { ConfigurationProblem } from '@shared-kernel/domain/value-objects/configuration-problem.vo';
import { TeamAddress } from '@shared-kernel/domain/value-objects/team-address.vo';
import { WorkingCopyStoreName } from '@shared-kernel/domain/value-objects/working-copy-names.vo';

export class LineViews {
  constructor(
    private readonly teams: TeamDirectoryPort,
    private readonly stores: KeptWorkingCopyStoresPort,
  ) {}

  async of(record: LineRecord): Promise<LineResourceDto | null> {
    const team = await this.teams.find(record.teamId);

    return team
      ? this.onTeam(
          record,
          team.key,
          await this.stores.keptIn(team.workspaceId),
        )
      : null;
  }

  onTeam(
    record: LineRecord,
    teamKey: string,
    kept: readonly WorkingCopyStoreName[],
  ): LineResourceDto {
    return {
      id: record.id,
      version: record.version,
      address: TeamAddress.of(teamKey, record.key).toString(),
      teamId: record.teamId.value,
      key: record.key,
      definition: record.definition,
      warnings: warningsOf(record, kept),
    };
  }
}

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
