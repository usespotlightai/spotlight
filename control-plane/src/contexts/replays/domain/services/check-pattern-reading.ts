import {
  reproductionOf,
  type SignalledRun,
} from '@replays/domain/services/pattern-recurrence';
import type { PatternAim } from '@replays/domain/value-objects/pattern-aim.vo';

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
 * - `unmeasured` when no run of them could be scored on its signal;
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

// ended: both the change's and the live config's replays ended, so every run of the pattern's tasks that will be scored was.
export const checkPatternReadingOf = (input: {
  readonly aim: PatternAim;
  readonly change: readonly SignalledRun[];
  readonly live: readonly SignalledRun[];
  readonly ended: boolean;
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
  if (live.scored === 0 || change.scored === 0) {
    return { ...reading, verdict: 'unmeasured' };
  }
  if (
    aim.reproducedAs(reproductionOf(aim, input.live, [])).failureKind === 'rate'
  ) {
    return { ...reading, verdict: 'not-reproduced' };
  }

  return {
    ...reading,
    verdict: lower(change, live) ? 'dropped' : 'not-dropped',
  };
};
