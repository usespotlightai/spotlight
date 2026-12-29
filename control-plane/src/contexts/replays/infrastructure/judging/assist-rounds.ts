import { createHash } from 'node:crypto';

import type { SettledSession } from '@replays/application/ports/session-outcomes';
import { ChangeJudgingRound } from '@replays/domain/value-objects/change-judging-round.vo';
import {
  isJudgingAttempt,
  type JudgingAttempt,
} from '@replays/domain/value-objects/judging-attempt';
import {
  PAIR_ORDERS,
  type PairOrder,
} from '@replays/domain/value-objects/pair-order';
import { SideBySideJudgingRound } from '@replays/domain/value-objects/side-by-side-judging-round.vo';
import {
  type JudgeProfile,
  judgeStampOf,
  type TeamJudge,
} from '@replays/domain/value-objects/team-judge.vo';
import { nonEmpty } from '@shared-kernel/domain/non-empty';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';

export const CHANGE_JUDGE_PURPOSE = 'replays.change-judge';

const CHANGE_JUDGING = 'change-judging';

export const SIDE_BY_SIDE_JUDGE_PURPOSE = 'replays.side-by-side-judge';

interface JudgeRunsOn {
  readonly harness: string;
  readonly profile: JudgeProfile;
  readonly model: string;
  readonly effort: string;
}

// basedOnRun gives the session the judged run's working copy, never its harness or model: runsOn is the team's judge.
export interface RoundSession {
  readonly purpose: string;
  readonly key: string;
  readonly basedOnRun: string;
  readonly runsOn: JudgeRunsOn;
}

const runsOnOf = (judge: TeamJudge, profile: JudgeProfile): JudgeRunsOn => ({
  harness: judge.harness,
  profile,
  model: judge.model,
  effort: judge.effort,
});

const keyOf = (...parts: readonly (string | number)[]): string =>
  parts.map((each) => encodeURIComponent(String(each))).join(':');

// Names the judge and its profile in a session's key, so a round asked of one is never answered by a session of another.
const judgeTagOf = (judge: TeamJudge, profile: JudgeProfile): string =>
  createHash('sha256')
    .update(judgeStampOf(judge, profile))
    .digest('hex')
    .slice(0, 12);

// A key may end with the judge's tag, or not when written before team judges: the round reads the same either way.
const partsOf = (
  key: string,
  prefix: string,
  count: number,
): readonly (string | undefined)[] | null => {
  const parts = key.split(':').map((each) => decodeURIComponent(each));

  return (parts.length === count + 1 || parts.length === count + 2) &&
    parts[0] === prefix &&
    parts.every((each) => each.trim().length > 0)
    ? parts.slice(1, count + 1)
    : null;
};

const attemptOf = (text: string | undefined): number | null => {
  const attempt = Number(text);

  return /^\d+$/.test(text ?? '') && attempt >= 1 ? attempt : null;
};

const readable = <T>(read: () => T | null): T | null => {
  try {
    return read();
  } catch {
    return null;
  }
};

export const changeSessionOf = (
  round: ChangeJudgingRound,
  judge: TeamJudge,
  profile: JudgeProfile,
): RoundSession => ({
  purpose: CHANGE_JUDGE_PURPOSE,
  key: keyOf(
    CHANGE_JUDGING,
    round.runId.value,
    round.judging,
    round.attempt,
    judgeTagOf(judge, profile),
  ),
  basedOnRun: round.runId.value,
  runsOn: runsOnOf(judge, profile),
});

export const changeRoundOf = (
  session: SettledSession,
): ChangeJudgingRound | null =>
  session.purpose === CHANGE_JUDGE_PURPOSE
    ? readable(() => {
        const [run, judging, attempt] =
          partsOf(session.key, CHANGE_JUDGING, 3) ?? [];
        const judged = attemptOf(judging);
        const tried = attemptOf(attempt);

        return nonEmpty(run) &&
          judged !== null &&
          isJudgingAttempt(judged) &&
          tried !== null
          ? ChangeJudgingRound.of({
              runId: RunId.of(run),
              judging: judged,
              attempt: tried,
            })
          : null;
      })
    : null;

// The sessions of one judging of any run, for a query: their purpose, and a regular expression their keys match, as changeSessionOf writes them and changeRoundOf reads them.
export const sessionsOfJudging = (
  judging: JudgingAttempt,
): { readonly purpose: string; readonly keys: string } => ({
  purpose: CHANGE_JUDGE_PURPOSE,
  keys: `^${CHANGE_JUDGING}:[^:]+:${judging}:`,
});

export const pairSessionOf = (
  round: SideBySideJudgingRound,
  pass: PairOrder,
  judge: TeamJudge,
  profile: JudgeProfile,
): RoundSession => ({
  purpose: SIDE_BY_SIDE_JUDGE_PURPOSE,
  key: keyOf(
    'side-by-side-judging',
    round.runId.value,
    round.otherRunId.value,
    round.attempt,
    pass,
    judgeTagOf(judge, profile),
  ),
  basedOnRun: round.runId.value,
  runsOn: runsOnOf(judge, profile),
});

export const pairRoundOf = (
  session: SettledSession,
): SideBySideJudgingRound | null =>
  session.purpose === SIDE_BY_SIDE_JUDGE_PURPOSE
    ? readable(() => {
        const [run, other, attempt, pass] =
          partsOf(session.key, 'side-by-side-judging', 4) ?? [];
        const tried = attemptOf(attempt);

        return nonEmpty(run) &&
          nonEmpty(other) &&
          tried !== null &&
          PAIR_ORDERS.some((each) => each === pass)
          ? SideBySideJudgingRound.of({
              runId: RunId.of(run),
              otherRunId: RunId.of(other),
              attempt: tried,
            })
          : null;
      })
    : null;
