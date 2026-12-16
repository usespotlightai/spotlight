import {
  reproductionOf,
  type SignalledRun,
} from '@replays/domain/services/pattern-recurrence';
import { agentStarted } from '@replays/domain/services/started-runs';
import type { PatternAim } from '@replays/domain/value-objects/pattern-aim.vo';
import type { ReplayOutcome } from '@replays/domain/value-objects/replay-outcome.vo';
import type { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import type { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';

export const CHECK_PATTERN_VERDICTS = [
  'running',
  'unmeasured',
  'not-reproduced',
  'dropped',
  'not-dropped',
] as const;

/**
 * How a check's change did on the pattern its pull request fixes:
 * - `running` until both replays of the pattern's tasks ended;
 * - `unmeasured` when no run of them could be scored on its signal, or too
 *   few of the live config's runs of them started their agent;
 * - `not-reproduced` when the live config showed the pattern in fewer than
 *   half its replays of them, so only its live rate can prove a fix;
 * - `dropped` when the change showed it in a smaller share of them than the
 *   live config did, and `not-dropped` when it did not.
 */
export type CheckPatternVerdict = (typeof CHECK_PATTERN_VERDICTS)[number];

interface Shown {
  readonly shown: number;
  readonly scored: number;
}

export interface CheckPatternReading {
  readonly shows: string;
  readonly tasks: number;
  readonly live: Shown;
  readonly change: Shown;
  readonly verdict: CheckPatternVerdict;
}

const shownOf = (runs: readonly SignalledRun[]): Shown => ({
  shown: runs.filter((each) => each.shown).length,
  scored: runs.length,
});

const lower = (one: Shown, other: Shown): boolean =>
  one.shown * other.scored < other.shown * one.scored;

const IN_PROGRESS: readonly string[] = ['queued', 'running'];

// Whether the replay ended, so every run of it that will be scored was.
export const replayEnded = (outcome: ReplayOutcome | null): boolean =>
  outcome !== null && !IN_PROGRESS.includes(outcome.current);

/**
 * The runs of a check's replay to score on its pattern's signal: the ended
 * runs of the pattern's tasks whose agent started. A claim is
 * marked only by a search's judge, so a check reads no run of a pattern that
 * compares on one.
 */
export const checkPatternRunsOf = (
  aim: PatternAim,
  outcome: ReplayOutcome | null,
): { readonly run: RunId; readonly taskId: TaskId }[] =>
  aim.claim !== null
    ? []
    : (outcome?.entries ?? []).flatMap((each) =>
        each.hasEnded &&
        each.run !== null &&
        aim.isPatternTask(each.taskId) &&
        agentStarted(each)
          ? [{ run: each.run, taskId: each.taskId }]
          : [],
      );

/**
 * The change's runs to score, each held to the live config's runs of its task
 * where the signal compares, as a search holds a candidate's replay to the
 * seed: a cost pattern then shows until the run costs clearly less than the
 * live config's run of the same task, not a fixed amount.
 */
export const checkPatternComparisonsOf = (
  aim: PatternAim,
  change: ReplayOutcome | null,
  live: ReplayOutcome | null,
): {
  readonly run: RunId;
  readonly taskId: TaskId;
  readonly against?: readonly RunId[];
}[] => {
  const liveRuns = checkPatternRunsOf(aim, live);

  return checkPatternRunsOf(aim, change).map((each) => {
    const against = liveRuns
      .filter((other) => other.taskId.equals(each.taskId))
      .map((other) => other.run);

    // With no live run of its task to compare with, the run is held to the absolute bar.
    return against.length > 0 ? { ...each, against } : each;
  });
};

// ended: both the change's and the live config's replays ended, so every run of the pattern's tasks that will be scored was. liveUnstarted: the tasks of the live config's runs whose agent never started.
export const checkPatternReadingOf = (input: {
  readonly aim: PatternAim;
  readonly change: readonly SignalledRun[];
  readonly live: readonly SignalledRun[];
  readonly ended: boolean;
  readonly liveUnstarted: readonly TaskId[];
}): CheckPatternReading => {
  const { aim } = input;
  const own = (runs: readonly SignalledRun[]) =>
    runs.filter((each) => aim.isPatternTask(each.taskId));
  const live = shownOf(own(input.live));
  const change = shownOf(own(input.change));
  const reading = {
    shows: aim.shows,
    tasks: new Set(own(input.live).map((each) => each.taskId.value)).size,
    live,
    change,
  };

  if (!input.ended) {
    return { ...reading, verdict: 'running' };
  }
  const reproduced = aim.reproducedAs(
    reproductionOf(aim, input.live, [], input.liveUnstarted),
  ).failureKind;

  if (change.scored === 0 || reproduced === 'unmeasured') {
    return { ...reading, verdict: 'unmeasured' };
  }
  if (reproduced === 'rate') {
    return { ...reading, verdict: 'not-reproduced' };
  }

  return {
    ...reading,
    verdict: lower(change, live) ? 'dropped' : 'not-dropped',
  };
};
