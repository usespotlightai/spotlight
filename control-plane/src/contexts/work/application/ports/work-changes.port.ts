import type { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import type { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';

export const WORK_CHANGES = Symbol('WORK_CHANGES');

export interface TouchedWork {
  readonly taskIds: readonly string[];
  readonly runIds: readonly string[];
  readonly chatIds: readonly string[];
  readonly noticeIds: readonly string[];
  readonly links: boolean;
}

export interface WorkChanges {
  readonly sequences: readonly number[];
  readonly layout: string;
  // Null when the changes since then are not known.
  readonly touched: TouchedWork | null;
}

export interface ChangesWanted {
  readonly since: readonly number[] | null;
  // Changes that only this person is told of, such as those of their chats.
  readonly person: UserId | null;
  // Why a queued run waits changes without a notice, so a list that shows it reads its queued runs each time.
  readonly queuedToo: boolean;
}

export interface WorkChangesPort {
  ofTeam(teamId: TeamId, wanted: ChangesWanted): Promise<WorkChanges>;

  inWorkspace(workspaceId: string, wanted: ChangesWanted): Promise<WorkChanges>;
}
