import type { QueuedRunStanding } from '@replays/domain/value-objects/calibration-wait';
import type { ChangeJudgingRound } from '@replays/domain/value-objects/change-judging-round.vo';
import type {
  JudgeProfile,
  TeamJudge,
} from '@replays/domain/value-objects/team-judge.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

export const JUDGING_WAITS = Symbol('REPLAYS_JUDGING_WAITS');

export interface JudgedRounds {
  readonly workspaceId: WorkspaceId;
  readonly judge: TeamJudge;
  readonly judgeProfile: JudgeProfile;
  readonly rounds: readonly ChangeJudgingRound[];
}

export interface JudgingWaitsPort {
  /** The queued sessions in which this judge judges these rounds, one for each session that waits. */
  of(asked: JudgedRounds): Promise<readonly QueuedRunStanding[]>;
}
