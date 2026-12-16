import type { TeamJudgeResourceDto } from '@configuration/application/dto/team-judge-resource.dto';
import { TeamJudgeMapper } from '@configuration/application/mappers/team-judge.mapper';
import type {
  ImportTeamJudgeQuery,
  ListTeamJudgesQuery,
  ReadTeamJudgeQuery,
} from '@configuration/application/queries/team-judge.queries';
import type { TeamJudgeRepository } from '@configuration/domain/repositories/team-judge.repository';
import { TeamJudgeId } from '@configuration/domain/value-objects/team-judge-id.vo';
import type { TeamDirectoryPort } from '@identity/application/ports/team-directory.port';
import type { WorkspaceAccessPort } from '@identity/application/ports/workspace-access.port';
import { rethrowAsApplicationError } from '@shared-kernel/application/errors/rethrow-as-application-error';
import type { QueryHandlerPort } from '@shared-kernel/application/ports/query-handler.port';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

export class ReadTeamJudgeHandler implements QueryHandlerPort<
  ReadTeamJudgeQuery,
  TeamJudgeResourceDto | null
> {
  constructor(
    private readonly access: WorkspaceAccessPort,
    private readonly teams: TeamDirectoryPort,
    private readonly judges: TeamJudgeRepository,
  ) {}

  async execute(
    query: ReadTeamJudgeQuery,
  ): Promise<TeamJudgeResourceDto | null> {
    try {
      const judge = await this.judges.withId(TeamJudgeId.of(query.judgeId));
      const visible =
        judge &&
        (await this.access.permissionsInWorkspaceOfTeam(
          judge.teamId,
          query.principal,
        ));
      const team = visible ? await this.teams.find(judge.teamId) : null;

      return judge && team ? TeamJudgeMapper.toResource(judge, team.key) : null;
    } catch (error) {
      rethrowAsApplicationError(error);
    }
  }
}

// The address of a team's judge is its team's key, as in core.
export class ImportTeamJudgeHandler implements QueryHandlerPort<
  ImportTeamJudgeQuery,
  TeamJudgeResourceDto | null
> {
  constructor(
    private readonly access: WorkspaceAccessPort,
    private readonly teams: TeamDirectoryPort,
    private readonly judges: TeamJudgeRepository,
  ) {}

  async execute(
    query: ImportTeamJudgeQuery,
  ): Promise<TeamJudgeResourceDto | null> {
    try {
      const workspace = await this.access.permissionsIn(
        WorkspaceId.of(query.workspaceId),
        query.principal,
      );
      const team = workspace
        ? (await this.teams.inWorkspace(workspace.workspaceId)).find(
            (each) => each.key === query.address.trim(),
          )
        : undefined;
      const judge = team ? await this.judges.ofTeam(team.id) : null;

      return team && judge ? TeamJudgeMapper.toResource(judge, team.key) : null;
    } catch (error) {
      rethrowAsApplicationError(error);
    }
  }
}

export class ListTeamJudgesHandler implements QueryHandlerPort<
  ListTeamJudgesQuery,
  readonly TeamJudgeResourceDto[] | null
> {
  constructor(
    private readonly access: WorkspaceAccessPort,
    private readonly teams: TeamDirectoryPort,
    private readonly judges: TeamJudgeRepository,
  ) {}

  async execute(
    query: ListTeamJudgesQuery,
  ): Promise<readonly TeamJudgeResourceDto[] | null> {
    try {
      const workspace = await this.access.permissionsIn(
        WorkspaceId.of(query.workspaceId),
        query.principal,
      );

      if (!workspace) {
        return null;
      }

      const teams = [
        ...(await this.teams.inWorkspace(workspace.workspaceId)),
      ].sort((one, other) => one.key.localeCompare(other.key));
      const judged = await Promise.all(
        teams.map(async (team) => {
          const judge = await this.judges.ofTeam(team.id);

          return judge ? [TeamJudgeMapper.toResource(judge, team.key)] : [];
        }),
      );

      return judged.flat();
    } catch (error) {
      rethrowAsApplicationError(error);
    }
  }
}
