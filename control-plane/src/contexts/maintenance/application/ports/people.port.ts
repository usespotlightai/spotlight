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

  // Whether they may file, dismiss and unlink patterns, retract and restore corrections, and ask for sweeps, for the team: a member of it or an admin of its workspace, now.
  mayAct(teamId: TeamId, userId: UserId): Promise<boolean>;
}
