import type { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

export const TEAM_JOIN_DATES = Symbol('TEAM_JOIN_DATES');

// When a person joined each of their teams, by team.
export type TeamJoinDates = ReadonlyMap<string, Date>;

export interface TeamJoinDatesPort {
  // In every workspace, so that a reader needs to know no workspace first.
  of(person: UserId): Promise<TeamJoinDates>;

  // Of everybody in the workspace, by person.
  ofAll(workspaceId: WorkspaceId): Promise<ReadonlyMap<string, TeamJoinDates>>;
}
