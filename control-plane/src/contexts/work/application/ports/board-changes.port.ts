import type { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import type { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';

export const BOARD_CHANGES = Symbol('BOARD_CHANGES');

export interface BoardChanges {
  readonly sequences: readonly number[];
  readonly layout: string;
  // Null when the log cannot tell which tasks changed.
  readonly taskIds: readonly TaskId[] | null;
}

export interface BoardChangesPort {
  since(teamId: TeamId, since: readonly number[] | null): Promise<BoardChanges>;
}
