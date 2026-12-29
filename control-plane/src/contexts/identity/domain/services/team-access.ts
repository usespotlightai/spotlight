import type { Team } from '@identity/domain/aggregates/team.aggregate';
import type { Workspace } from '@identity/domain/aggregates/workspace.aggregate';
import { Permissions } from '@identity/domain/value-objects/permissions.vo';
import type { Principal } from '@shared-kernel/domain/value-objects/principal.vo';
import type { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';

export const TeamAccess = {
  permissionsInWorkspaceOf(
    team: Team,
    workspace: Workspace,
    principal: Principal,
  ): Permissions {
    return team.isDeleted || !team.workspaceId.equals(workspace.id)
      ? Permissions.none
      : workspace.permissionsFor(principal);
  },

  actsOnTeam(team: Team, workspace: Workspace, principal: Principal): boolean {
    const permissions = TeamAccess.permissionsInWorkspaceOf(
      team,
      workspace,
      principal,
    );

    return (
      permissions.reads &&
      (principal.kind === 'token' ||
        permissions.isAdmin ||
        team.hasMember(principal.userId))
    );
  },

  // Everybody who acts on each of the teams, in the order of the teams. A large workspace has thousands of members and many teams, so it asks for the
  // permissions of each member once.
  actorsOnEach(
    teams: readonly Team[],
    workspace: Workspace,
  ): readonly (readonly UserId[])[] {
    const active = workspace.activeMembers;

    return teams.map((team) => {
      if (team.isDeleted || !team.workspaceId.equals(workspace.id)) {
        return [];
      }

      const onTeam = new Set(team.members.map((each) => each.value));

      return active
        .filter(({ userId, isAdmin }) => isAdmin || onTeam.has(userId.value))
        .map(({ userId }) => userId);
    });
  },

  joinedTeam(team: Team, workspace: Workspace, principal: Principal): boolean {
    return (
      principal.kind === 'person' &&
      team.hasMember(principal.userId) &&
      TeamAccess.actsOnTeam(team, workspace, principal)
    );
  },
};
