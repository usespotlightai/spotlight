import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

export const TEAM_JOIN_DATES = Symbol('TEAM_JOIN_DATES');

// By team, and then by person.
export type TeamJoinDates = ReadonlyMap<string, ReadonlyMap<string, Date>>;

export interface TeamJoinDatesPort {
  in(workspaceId: WorkspaceId): Promise<TeamJoinDates>;
}
