import type {
  SessionWaiting,
  SettledSession,
  SessionRefused,
} from '@replays/application/ports/session-outcomes';
import type { AskedComparison } from '@replays/application/ports/side-by-side-judge-sessions.port';
import type { PairJudgment } from '@replays/domain/value-objects/pair-judgment';
import type { PairOrder } from '@replays/domain/value-objects/pair-order';
import type { SideBySideJudgingRound } from '@replays/domain/value-objects/side-by-side-judging-round.vo';
import type {
  JudgeProfile,
  TeamJudge,
} from '@replays/domain/value-objects/team-judge.vo';
import type { JudgeCriteria } from '@shared-kernel/domain/value-objects/judge-criteria.vo';
import type { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';

export const PAIR_JUDGE = Symbol('REPLAYS_PAIR_JUDGE');

export interface PairJudgeOrder {
  readonly workspaceId: string;
  readonly judge: TeamJudge;
  readonly judgeProfile: JudgeProfile;
  readonly round: SideBySideJudgingRound;
  readonly reference: RunId;
  readonly referenceStacks: readonly string[];
  readonly criteria: JudgeCriteria;
  readonly orders: readonly PairOrder[];
}

export interface PairJudgePort {
  /** Answers waiting while a judging session has not submitted its verdict. */
  judge(
    order: PairJudgeOrder,
  ): Promise<PairJudgment | SessionWaiting | SessionRefused>;

  /**
   * Takes back each session of the round that no runner took. True when no verdict can come any more, as one of them is
   * gone, and none is still to be queued; one that a runner took ends its work all the same.
   */
  withdraw(asked: AskedComparison): Promise<boolean>;

  /** The round a settled session judged a pass of, or null when it judged no pair for replays. */
  roundOf(session: SettledSession): SideBySideJudgingRound | null;
}
