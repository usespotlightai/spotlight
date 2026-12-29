import type { Principal } from '@shared-kernel/domain/value-objects/principal.vo';
import type { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import type { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

export const WORKSPACE_ACCESS = Symbol('WORKSPACE_ACCESS');

export type TokenScopeName =
  | 'read'
  | 'plan'
  | 'configure'
  | 'secrets'
  | 'runners'
  | 'trusts';

export interface WorkspaceMembership {
  readonly workspaceId: WorkspaceId;
  readonly slug: string;
  readonly viewer: UserId;
  readonly isAdmin: boolean;
}

export interface TeamWorkspaceMembership extends WorkspaceMembership {
  readonly teamId: TeamId;
}

export interface WorkspacePermissions {
  readonly workspaceId: WorkspaceId;
  readonly slug: string;
  readonly plans: boolean;
  readonly configures: boolean;
  readonly scopes: ReadonlySet<TokenScopeName>;
  readonly isAdmin: boolean;
}

export interface TeamPermissions extends WorkspacePermissions {
  readonly teamId: TeamId;
}

// Somebody who acts on a team: a member of it, or an admin of its workspace.
export interface TeamActor {
  readonly workspaceId: WorkspaceId;
  // False only for a token without the scope to plan; a person who acts on the team always may.
  readonly mayPlan: boolean;
}

interface TeamAccessEntry {
  readonly teamId: TeamId;
  readonly sees: boolean;
  readonly actsOn: boolean;
  readonly joined: boolean;
  // Everybody who acts on the team now: its members and the admins of the workspace, without those who are suspended.
  readonly actors: readonly UserId[];
}

export type TeamAccessOfPerson = Pick<TeamAccessEntry, 'actsOn' | 'joined'>;

export type TeamAccessAmongActors = Pick<
  TeamAccessEntry,
  'actsOn' | 'joined' | 'actors'
>;

export interface WorkspaceTeamAccess {
  readonly workspaceId: WorkspaceId;
  readonly teams: readonly TeamAccessEntry[];
  // The person is an owner or an admin of the workspace.
  readonly isAdmin: boolean;
}

export interface MemberTeamAccess extends WorkspaceTeamAccess {
  readonly viewer: UserId;
}

export interface WorkspaceAccessPort {
  mayView(viewer: UserId, workspaceId: WorkspaceId): Promise<boolean>;

  viewableOf(
    viewer: UserId,
    workspaceIds: readonly WorkspaceId[],
  ): Promise<readonly WorkspaceId[]>;

  inWorkspace(
    slug: string,
    viewer: UserId,
  ): Promise<WorkspaceMembership | null>;

  teamAccessIn(
    slug: string,
    viewer: UserId,
  ): Promise<WorkspaceTeamAccess | null>;

  // Null for one who is no member of the workspace, or is suspended from it.
  teamAccessOfMember(
    workspaceId: WorkspaceId,
    viewer: UserId,
  ): Promise<WorkspaceTeamAccess | null>;

  teamAccessOfMembers(
    workspaceId: WorkspaceId,
  ): Promise<readonly MemberTeamAccess[]>;

  inWorkspaceOfTeam(
    teamId: TeamId,
    viewer: UserId,
  ): Promise<TeamWorkspaceMembership | null>;

  permissionsIn(
    workspaceId: WorkspaceId,
    principal: Principal,
  ): Promise<WorkspacePermissions | null>;

  permissionsInSlug(
    slug: string,
    principal: Principal,
  ): Promise<WorkspacePermissions | null>;

  permissionsInWorkspaceOfTeam(
    teamId: TeamId,
    principal: Principal,
  ): Promise<TeamPermissions | null>;

  permissionsAsTeamMember(
    teamId: TeamId,
    principal: Principal,
  ): Promise<TeamPermissions | null>;

  // Null for one who does not act on the team.
  actorOnTeam(teamId: TeamId, principal: Principal): Promise<TeamActor | null>;

  accessOnTeam(
    teamId: TeamId,
    principal: Principal,
  ): Promise<TeamAccessOfPerson>;

  // With everybody else who acts on the team. That takes a look at each member of the workspace.
  accessAmongActors(
    teamId: TeamId,
    principal: Principal,
  ): Promise<TeamAccessAmongActors>;

  mayPlan(principal: Principal): boolean;
}
