import type {
  SessionFailed,
  SessionWaiting,
  SettledSession,
} from '@replays/application/ports/session-outcomes';
import type { PairVerdict } from '@replays/domain/services/grounded-pair';
import type { ReferenceChange } from '@replays/domain/services/judge-evidence';
import type { PairedChange } from '@replays/domain/services/pair-evidence';
import type { PairOrder } from '@replays/domain/value-objects/pair-order';
import type { SideBySideJudgingRound } from '@replays/domain/value-objects/side-by-side-judging-round.vo';

export const SIDE_BY_SIDE_JUDGE_SESSIONS = Symbol(
  'REPLAYS_SIDE_BY_SIDE_JUDGE_SESSIONS',
);

export interface SideBySideJudgeRequest {
  readonly workspaceId: string;
  readonly round: SideBySideJudgingRound;
  readonly pass: PairOrder;
  readonly claims: readonly string[];
  readonly title: string;
  readonly description: string | null;
  readonly a: PairedChange;
  readonly b: PairedChange;
  readonly reference: ReferenceChange;
}

export interface SideBySideJudgeAnswer {
  readonly status: 'judged';
  readonly verdict: PairVerdict;
  readonly model: string;
}

export interface SideBySideJudgeSessionsPort {
  judgePair(
    request: SideBySideJudgeRequest,
  ): Promise<SideBySideJudgeAnswer | SessionFailed | SessionWaiting>;

  roundOf(session: SettledSession): SideBySideJudgingRound | null;
}
