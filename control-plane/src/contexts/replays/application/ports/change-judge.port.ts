import type { AskedRound } from '@replays/application/ports/change-judge-sessions.port';
import type {
  SessionWaiting,
  SettledSession,
  SessionRefused,
} from '@replays/application/ports/session-outcomes';
import type { ChangeJudgingRound } from '@replays/domain/value-objects/change-judging-round.vo';
import type { ChangeJudgment } from '@replays/domain/value-objects/change-judgment';
import type {
  JudgeProfile,
  TeamJudge,
} from '@replays/domain/value-objects/team-judge.vo';
import type { JudgeCriteria } from '@shared-kernel/domain/value-objects/judge-criteria.vo';
import type { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';

export const CHANGE_JUDGE = Symbol('REPLAYS_CHANGE_JUDGE');

export interface ChangeJudgeOrder {
  readonly workspaceId: string;
  readonly judge: TeamJudge;
  readonly judgeProfile: JudgeProfile;
  readonly round: ChangeJudgingRound;
  readonly criteria: JudgeCriteria;
  readonly reference: RunId;
  readonly referenceStacks: readonly string[];
  readonly guidanceRequested: boolean;
}

export interface ChangeJudgePort {
  judge(
    order: ChangeJudgeOrder,
  ): Promise<ChangeJudgment | SessionWaiting | SessionRefused>;

  /** Takes back the round's session while no runner took it; false when it may still answer. */
  withdraw(asked: AskedRound): Promise<boolean>;

  roundOf(session: SettledSession): ChangeJudgingRound | null;
}
