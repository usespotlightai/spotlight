import type {
  MemberTeamAccess,
  TeamAccessAmongActors,
  TeamAccessOfPerson,
  TeamPermissions,
  TeamActor,
  WorkspaceTeamAccess,
  TeamWorkspaceMembership,
  WorkspaceAccessPort,
  WorkspaceMembership,
  WorkspacePermissions,
} from '@identity/application/ports/workspace-access.port';
import type { WorkspaceRolesPort } from '@identity/application/ports/workspace-roles.port';
import type { Team } from '@identity/domain/aggregates/team.aggregate';
import type { Workspace } from '@identity/domain/aggregates/workspace.aggregate';
import type { TeamRepository } from '@identity/domain/repositories/team.repository';
import type { WorkspaceRepository } from '@identity/domain/repositories/workspace.repository';
import { TeamAccess } from '@identity/domain/services/team-access';
import { Permissions } from '@identity/domain/value-objects/permissions.vo';
import { WorkspaceRole } from '@identity/domain/value-objects/workspace-role.vo';
import { WorkspaceSlug } from '@identity/domain/value-objects/workspace-slug.vo';
import {
  PersonPrincipal,
  type Principal,
} from '@shared-kernel/domain/value-objects/principal.vo';
import type { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import type { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

const published = (
  workspace: Workspace,
  permissions: Permissions,
): WorkspacePermissions | null =>
  permissions.reads
    ? {
        workspaceId: workspace.id,
        slug: workspace.slug.value,
        plans: permissions.plans,
        configures: permissions.configures,
        scopes: new Set(permissions.allowedScopes.map((scope) => scope.value)),
        isAdmin: permissions.isAdmin,
      }
    : null;

const permissionsIn = (
  workspace: Workspace | null,
  principal: Principal,
): WorkspacePermissions | null =>
  workspace ? published(workspace, workspace.permissionsFor(principal)) : null;

const membershipOf = (
  permissions: WorkspacePermissions,
  viewer: UserId,
): WorkspaceMembership => ({
  workspaceId: permissions.workspaceId,
  slug: permissions.slug,
  viewer,
  isAdmin: permissions.isAdmin,
});

interface PlacedTeam {
  readonly team: Team;
  readonly workspace: Workspace;
}

const accessOf = (
  { team, workspace }: PlacedTeam,
  principal: Principal,
): TeamAccessOfPerson => ({
  actsOn: TeamAccess.actsOnTeam(team, workspace, principal),
  joined: TeamAccess.joinedTeam(team, workspace, principal),
});

interface StaffedTeam {
  readonly team: Team;
  readonly actors: readonly UserId[];
}

const staffed = (
  workspace: Workspace,
  teams: readonly Team[],
): readonly StaffedTeam[] => {
  const actors = TeamAccess.actorsOnEach(teams, workspace);

  return teams.map((team, index) => ({ team, actors: actors[index] }));
};

const teamAccessOf = (
  workspace: Workspace,
  teams: readonly StaffedTeam[],
  principal: Principal,
): WorkspaceTeamAccess => ({
  workspaceId: workspace.id,
  teams: teams.map(({ team, actors }) => ({
    teamId: team.id,
    sees: TeamAccess.permissionsInWorkspaceOf(team, workspace, principal).reads,
    actsOn: TeamAccess.actsOnTeam(team, workspace, principal),
    joined: TeamAccess.joinedTeam(team, workspace, principal),
    actors,
  })),
  isAdmin: workspace.permissionsFor(principal).isAdmin,
});

export class WorkspaceAccess implements WorkspaceAccessPort {
  constructor(
    private readonly roles: WorkspaceRolesPort,
    private readonly workspaces: WorkspaceRepository,
    private readonly teams: TeamRepository,
  ) {}

  async mayView(viewer: UserId, workspaceId: WorkspaceId): Promise<boolean> {
    return (await this.viewableOf(viewer, [workspaceId])).length > 0;
  }

  async viewableOf(
    viewer: UserId,
    workspaceIds: readonly WorkspaceId[],
  ): Promise<readonly WorkspaceId[]> {
    if (workspaceIds.length === 0) {
      return [];
    }

    const roles = await this.roles.rolesOf(viewer, workspaceIds);

    return workspaceIds.filter((each) => {
      const role = roles.get(each.value);

      return (
        role !== undefined && Permissions.ofRole(WorkspaceRole.of(role)).reads
      );
    });
  }

  async inWorkspace(
    slug: string,
    viewer: UserId,
  ): Promise<WorkspaceMembership | null> {
    const permissions = permissionsIn(
      await this.workspaces.findBySlug(WorkspaceSlug.of(slug)),
      PersonPrincipal.of(viewer),
    );

    return permissions ? membershipOf(permissions, viewer) : null;
  }

  async teamAccessIn(
    slug: string,
    viewer: UserId,
  ): Promise<WorkspaceTeamAccess | null> {
    return this.teamAccessTo(
      await this.workspaces.findBySlug(WorkspaceSlug.of(slug)),
      viewer,
    );
  }

  async teamAccessOfMember(
    workspaceId: WorkspaceId,
    viewer: UserId,
  ): Promise<WorkspaceTeamAccess | null> {
    return this.teamAccessTo(await this.workspaces.find(workspaceId), viewer);
  }

  async teamAccessOfMembers(
    workspaceId: WorkspaceId,
  ): Promise<readonly MemberTeamAccess[]> {
    const workspace = await this.workspaces.find(workspaceId);

    if (!workspace) {
      return [];
    }

    const teams = staffed(
      workspace,
      await this.teams.ofWorkspace(workspace.id),
    );

    return workspace.members.flatMap((member): MemberTeamAccess[] => {
      const principal = PersonPrincipal.of(member.userId);
      return workspace.permissionsFor(principal).reads
        ? [
            {
              ...teamAccessOf(workspace, teams, principal),
              viewer: member.userId,
            },
          ]
        : [];
    });
  }

  async inWorkspaceOfTeam(
    teamId: TeamId,
    viewer: UserId,
  ): Promise<TeamWorkspaceMembership | null> {
    const permissions = await this.permissionsInWorkspaceOfTeam(
      teamId,
      PersonPrincipal.of(viewer),
    );

    return permissions
      ? { ...membershipOf(permissions, viewer), teamId: permissions.teamId }
      : null;
  }

  async permissionsIn(
    workspaceId: WorkspaceId,
    principal: Principal,
  ): Promise<WorkspacePermissions | null> {
    return permissionsIn(await this.workspaces.find(workspaceId), principal);
  }

  async permissionsInSlug(
    slug: string,
    principal: Principal,
  ): Promise<WorkspacePermissions | null> {
    return permissionsIn(
      await this.workspaces.findBySlug(WorkspaceSlug.of(slug)),
      principal,
    );
  }

  async permissionsInWorkspaceOfTeam(
    teamId: TeamId,
    principal: Principal,
  ): Promise<TeamPermissions | null> {
    return this.grantedOnTeam(teamId, (team, workspace) =>
      published(
        workspace,
        TeamAccess.permissionsInWorkspaceOf(team, workspace, principal),
      ),
    );
  }

  async permissionsAsTeamMember(
    teamId: TeamId,
    principal: Principal,
  ): Promise<TeamPermissions | null> {
    return this.grantedOnTeam(teamId, (team, workspace) =>
      TeamAccess.actsOnTeam(team, workspace, principal)
        ? published(workspace, workspace.permissionsFor(principal))
        : null,
    );
  }

  async actorOnTeam(
    teamId: TeamId,
    principal: Principal,
  ): Promise<TeamActor | null> {
    const permissions = await this.permissionsAsTeamMember(teamId, principal);

    return (
      permissions && {
        workspaceId: permissions.workspaceId,
        mayPlan: this.mayPlan(principal),
      }
    );
  }

  async accessOnTeam(
    teamId: TeamId,
    principal: Principal,
  ): Promise<TeamAccessOfPerson> {
    const placed = await this.placed(teamId);

    return placed
      ? accessOf(placed, principal)
      : { actsOn: false, joined: false };
  }

  async accessAmongActors(
    teamId: TeamId,
    principal: Principal,
  ): Promise<TeamAccessAmongActors> {
    const placed = await this.placed(teamId);

    return placed
      ? {
          ...accessOf(placed, principal),
          actors: TeamAccess.actorsOnEach([placed.team], placed.workspace)[0],
        }
      : { actsOn: false, joined: false, actors: [] };
  }

  mayPlan(principal: Principal): boolean {
    return Permissions.global(principal).plans;
  }

  private async teamAccessTo(
    workspace: Workspace | null,
    viewer: UserId,
  ): Promise<WorkspaceTeamAccess | null> {
    const principal = PersonPrincipal.of(viewer);

    return workspace?.permissionsFor(principal).reads === true
      ? teamAccessOf(
          workspace,
          staffed(workspace, await this.teams.ofWorkspace(workspace.id)),
          principal,
        )
      : null;
  }

  private async grantedOnTeam(
    teamId: TeamId,
    granted: (team: Team, workspace: Workspace) => WorkspacePermissions | null,
  ): Promise<TeamPermissions | null> {
    const placed = await this.placed(teamId);
    const permissions = placed && granted(placed.team, placed.workspace);

    return placed && permissions
      ? { ...permissions, teamId: placed.team.id }
      : null;
  }

  private async placed(teamId: TeamId): Promise<PlacedTeam | null> {
    const team = await this.teams.find(teamId);
    const workspace = team
      ? await this.workspaces.find(team.workspaceId)
      : null;

    return team && workspace ? { team, workspace } : null;
  }
}
