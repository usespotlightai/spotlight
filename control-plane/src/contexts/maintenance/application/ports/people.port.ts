import type { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import type { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

export const PEOPLE = Symbol('MAINTENANCE_PEOPLE');

export interface TeamViewer {
  readonly workspaceId: WorkspaceId;
  readonly by: UserId;
}

export interface PeoplePort {
  viewerOf(teamId: TeamId, userId: UserId): Promise<TeamViewer | null>;

  // Whether they may start what costs the team money: a member of the team or an admin of its workspace, now.
  maySpend(teamId: TeamId, userId: UserId): Promise<boolean>;
}
