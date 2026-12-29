import type {
  SessionFailed,
  SessionWaiting,
  SettledSession,
  SessionRefused,
} from '@replays/application/ports/session-outcomes';
import type { Verdict } from '@replays/domain/services/grounded-verdict';
import type {
  JudgedHunk,
  JudgedReference,
  JudgedStationRound,
  JudgedStep,
} from '@replays/domain/services/judge-evidence';
import type { ChangeJudgingRound } from '@replays/domain/value-objects/change-judging-round.vo';
import type {
  JudgeProfile,
  TeamJudge,
} from '@replays/domain/value-objects/team-judge.vo';

export const CHANGE_JUDGE_SESSIONS = Symbol('REPLAYS_CHANGE_JUDGE_SESSIONS');

export interface ChangeJudgeRequest {
  readonly workspaceId: string;
  /** The team's judge, which the session runs on whatever the judged run ran on. */
  readonly judge: TeamJudge;
  readonly judgeProfile: JudgeProfile;
  readonly round: ChangeJudgingRound;
  readonly claims: readonly string[];
  readonly title: string;
  readonly description: string | null;
  /** Round 2 and on of the task at the station; null for its first. */
  readonly stationRound: JudgedStationRound | null;
  readonly steps: readonly JudgedStep[];
  readonly stepsLeftOut: number;
  readonly hunks: readonly JudgedHunk[];
  readonly hunksLeftOut: number;
  readonly reference: JudgedReference;
  readonly guidanceRequested: boolean;
  readonly blockedTools: readonly string[];
  /** A replay's run, in a sandbox; false for the work a station did on the task itself, as people received it. */
  readonly replayed: boolean;
}

export interface ChangeJudgeAnswer {
  readonly status: 'judged';
  readonly verdict: Verdict;
  readonly guidance: string | null;
  readonly model: string;
}

/** The round a judge was asked, as its session was ordered. */
export type AskedRound = Pick<
  ChangeJudgeRequest,
  'workspaceId' | 'judge' | 'judgeProfile' | 'round'
>;

export interface ChangeJudgeSessionsPort {
  judge(
    request: ChangeJudgeRequest,
  ): Promise<
    ChangeJudgeAnswer | SessionFailed | SessionWaiting | SessionRefused
  >;

  /** Takes back the round's session while no runner took it; false when it may still answer. */
  withdraw(asked: AskedRound): Promise<boolean>;

  roundOf(session: SettledSession): ChangeJudgingRound | null;
}
