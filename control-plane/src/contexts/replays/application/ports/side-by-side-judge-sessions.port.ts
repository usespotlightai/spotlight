import type {
  SessionFailed,
  SessionWaiting,
  SettledSession,
  SessionRefused,
} from '@replays/application/ports/session-outcomes';
import type { PairVerdict } from '@replays/domain/services/grounded-pair';
import type { JudgedReference } from '@replays/domain/services/judge-evidence';
import type { PairedRun } from '@replays/domain/services/pair-evidence';
import type { PairOrder } from '@replays/domain/value-objects/pair-order';
import type { SideBySideJudgingRound } from '@replays/domain/value-objects/side-by-side-judging-round.vo';
import type {
  JudgeProfile,
  TeamJudge,
} from '@replays/domain/value-objects/team-judge.vo';

export const SIDE_BY_SIDE_JUDGE_SESSIONS = Symbol(
  'REPLAYS_SIDE_BY_SIDE_JUDGE_SESSIONS',
);

export interface SideBySideJudgeRequest {
  readonly workspaceId: string;
  /** The team's judge, which every pass runs on whatever either run ran on. */
  readonly judge: TeamJudge;
  readonly judgeProfile: JudgeProfile;
  readonly round: SideBySideJudgingRound;
  readonly pass: PairOrder;
  readonly claims: readonly string[];
  readonly title: string;
  readonly description: string | null;
  /** A and B as hunks against an accepted change, or as steps against the note an accepted run handed over. */
  readonly a: PairedRun;
  readonly b: PairedRun;
  readonly reference: JudgedReference;
}

export interface SideBySideJudgeAnswer {
  readonly status: 'judged';
  readonly verdict: PairVerdict;
  readonly model: string;
}

/** The round two judges were asked, one for each order, as their sessions were ordered. */
export type AskedComparison = Pick<
  SideBySideJudgeRequest,
  'workspaceId' | 'judge' | 'judgeProfile' | 'round'
>;

export interface SideBySideJudgeSessionsPort {
  judgePair(
    request: SideBySideJudgeRequest,
  ): Promise<
    SideBySideJudgeAnswer | SessionFailed | SessionWaiting | SessionRefused
  >;

  /**
   * Takes back each session of the round that no runner took. True when no verdict can come any more, as one of them is
   * gone, and none is still to be queued; one that a runner took ends its work all the same.
   */
  withdraw(asked: AskedComparison): Promise<boolean>;

  roundOf(session: SettledSession): SideBySideJudgingRound | null;
}
