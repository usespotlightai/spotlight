import type { TeamDirectoryPort } from '@identity/application/ports/team-directory.port';
import type { WorkspaceAccessPort } from '@identity/application/ports/workspace-access.port';
import type { PeoplePort } from '@replays/application/ports/people.port';
import type { Membership } from '@replays/application/services/team-access';
import type { Principal } from '@shared-kernel/domain/value-objects/principal.vo';
import type { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';

export class People implements PeoplePort {
  constructor(
    private readonly access: WorkspaceAccessPort,
    private readonly teams: TeamDirectoryPort,
  ) {}

  async membershipOn(
    teamId: TeamId,
    principal: Principal,
  ): Promise<Membership | null> {
    const actor = await this.access.actorOnTeam(teamId, principal);

    return (
      actor && {
        workspaceId: actor.workspaceId,
        mayPlan: actor.mayPlan,
      }
    );
  }

  async teamKey(teamId: TeamId): Promise<string | null> {
    return (await this.teams.find(teamId))?.key ?? null;
  }
}
