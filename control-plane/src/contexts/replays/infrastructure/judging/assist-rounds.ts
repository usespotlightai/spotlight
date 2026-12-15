import type { SettledSession } from '@replays/application/ports/session-outcomes';
import { ChangeJudgingRound } from '@replays/domain/value-objects/change-judging-round.vo';
import { JUDGE_MODELS } from '@replays/domain/value-objects/judge-model';
import { isJudgingAttempt } from '@replays/domain/value-objects/judging-attempt';
import {
  PAIR_ORDERS,
  type PairOrder,
} from '@replays/domain/value-objects/pair-order';
import { SideBySideJudgingRound } from '@replays/domain/value-objects/side-by-side-judging-round.vo';
import { nonEmpty } from '@shared-kernel/domain/non-empty';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';

export const CHANGE_JUDGE_PURPOSE = 'replays.change-judge';

export const SIDE_BY_SIDE_JUDGE_PURPOSE = 'replays.side-by-side-judge';

// basedOnRun gives the session the judged run's working copy, never its model: models pins the judge's.
export interface RoundSession {
  readonly purpose: string;
  readonly key: string;
  readonly basedOnRun: string;
  readonly models: typeof JUDGE_MODELS;
}

const keyOf = (...parts: readonly (string | number)[]): string =>
  parts.map((each) => encodeURIComponent(String(each))).join(':');

const partsOf = (
  key: string,
  prefix: string,
  count: number,
): readonly (string | undefined)[] | null => {
  const parts = key.split(':').map((each) => decodeURIComponent(each));

  return parts.length === count + 1 &&
    parts[0] === prefix &&
    parts.every((each) => each.trim().length > 0)
    ? parts.slice(1)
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

export const changeSessionOf = (round: ChangeJudgingRound): RoundSession => ({
  purpose: CHANGE_JUDGE_PURPOSE,
  key: keyOf('change-judging', round.runId.value, round.judging, round.attempt),
  basedOnRun: round.runId.value,
  models: JUDGE_MODELS,
});

export const changeRoundOf = (
  session: SettledSession,
): ChangeJudgingRound | null =>
  session.purpose === CHANGE_JUDGE_PURPOSE
    ? readable(() => {
        const [run, judging, attempt] =
          partsOf(session.key, 'change-judging', 3) ?? [];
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

export const pairSessionOf = (
  round: SideBySideJudgingRound,
  pass: PairOrder,
): RoundSession => ({
  purpose: SIDE_BY_SIDE_JUDGE_PURPOSE,
  key: keyOf(
    'side-by-side-judging',
    round.runId.value,
    round.otherRunId.value,
    round.attempt,
    pass,
  ),
  basedOnRun: round.runId.value,
  models: JUDGE_MODELS,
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
