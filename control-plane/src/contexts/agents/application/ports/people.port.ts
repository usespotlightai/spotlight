import type { TeamStanding } from '@agents/domain/services/agent-rights';
import type { Principal } from '@shared-kernel/domain/value-objects/principal.vo';
import type { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import type { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

export const PEOPLE = Symbol('PEOPLE');

export interface StandingOnTeam extends TeamStanding {
  readonly teamId: TeamId;
  readonly workspaceId: WorkspaceId;
  // Belongs to the team, so an admin who only manages it does not.
  readonly isMember: boolean;
}

export interface PeoplePort {
  // Null for one who does not see the team.
  standingOn(
    teamId: TeamId,
    principal: Principal,
  ): Promise<StandingOnTeam | null>;

  // On each team of the workspace that the person sees. Null for one who does not see the workspace.
  standingsIn(
    slug: string,
    viewer: UserId,
  ): Promise<readonly StandingOnTeam[] | null>;
}
