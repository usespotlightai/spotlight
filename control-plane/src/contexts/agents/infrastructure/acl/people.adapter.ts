import type {
  PeoplePort,
  StandingOnTeam,
} from '@agents/application/ports/people.port';
import type { WorkspaceAccessPort } from '@identity/application/ports/workspace-access.port';
import type { Principal } from '@shared-kernel/domain/value-objects/principal.vo';
import type { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import type { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';

export class People implements PeoplePort {
  constructor(private readonly access: WorkspaceAccessPort) {}

  async standingOn(
    teamId: TeamId,
    principal: Principal,
  ): Promise<StandingOnTeam | null> {
    const seen = await this.access.permissionsInWorkspaceOfTeam(
      teamId,
      principal,
    );

    if (!seen) {
      return null;
    }

    const { actsOn, joined } = await this.access.accessOnTeam(
      teamId,
      principal,
    );

    return {
      teamId: seen.teamId,
      workspaceId: seen.workspaceId,
      actsOnTeam: actsOn,
      isMember: joined,
      isAdmin: seen.isAdmin,
    };
  }

  async standingsIn(
    slug: string,
    viewer: UserId,
  ): Promise<readonly StandingOnTeam[] | null> {
    const access = await this.access.teamAccessIn(slug, viewer);

    return (
      access &&
      access.teams
        .filter((each) => each.sees)
        .map((each) => ({
          teamId: each.teamId,
          workspaceId: access.workspaceId,
          actsOnTeam: each.actsOn,
          isMember: each.joined,
          isAdmin: access.isAdmin,
        }))
    );
  }
}
