import { InvalidSearchError } from '@replays/domain/exceptions/invalid-search.error';
import { nonEmpty } from '@shared-kernel/domain/non-empty';
import type { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import type { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';

// `conditional`: a noisy signal, which counts as reproduced only when the pattern's tasks show it more often than the other tasks.
export type SignalGate = 'yes' | 'conditional';

// What the seed's replays showed: on the pattern's tasks, and on the other tasks of the set for the base rate.
export interface PatternReproduction {
  readonly tasks: number;
  readonly shown: number;
  readonly scored: number;
  readonly otherShown: number;
  readonly otherScored: number;
}

export interface PatternRun {
  readonly runId: RunId;
  readonly taskId: TaskId;
}

// Task-bound: it recurs on its own tasks, so replay can prove a fix. Rate: it hits runs at random, so only a canary can. Unmeasured: no seed replay of its tasks could be scored.
export type PatternFailureKind = 'task-bound' | 'rate' | 'unmeasured';

const rateOf = (shown: number, scored: number): number =>
  scored === 0 ? 0 : shown / scored;

const counted = (count: number): boolean =>
  Number.isSafeInteger(count) && count >= 0;

/**
 * The pattern a search was asked to fix, fixed before any proposer runs: its
 * per-run signal as maintenance registered it, the tasks and runs it was
 * found on, and once the seed's replays end, whether they reproduce it.
 */
export class PatternAim {
  private constructor(
    readonly code: string,
    readonly shows: string,
    readonly gate: SignalGate,
    readonly tasks: readonly TaskId[],
    readonly runs: readonly PatternRun[],
    readonly reproduction: PatternReproduction | null,
  ) {}

  static of(input: {
    code: string;
    shows: string;
    gate: SignalGate;
    tasks: readonly TaskId[];
    runs: readonly PatternRun[];
    reproduction?: PatternReproduction | null;
  }): PatternAim {
    if (!nonEmpty(input.code.trim()) || !nonEmpty(input.shows.trim())) {
      throw new InvalidSearchError(
        'aims at a pattern only with its signal and what it shows',
      );
    }
    if (
      input.tasks.length === 0 ||
      !input.runs.every((run) =>
        input.tasks.some((task) => task.equals(run.taskId)),
      )
    ) {
      throw new InvalidSearchError(
        'aims at a pattern found on some task, with runs of its tasks only',
      );
    }

    const reproduction = input.reproduction ?? null;

    if (
      reproduction !== null &&
      (![
        reproduction.tasks,
        reproduction.shown,
        reproduction.scored,
        reproduction.otherShown,
        reproduction.otherScored,
      ].every(counted) ||
        reproduction.shown > reproduction.scored ||
        reproduction.otherShown > reproduction.otherScored ||
        reproduction.tasks > reproduction.scored)
    ) {
      throw new InvalidSearchError(
        'counts no more replays showing its pattern than it scored',
      );
    }

    return new PatternAim(
      input.code,
      input.shows,
      input.gate,
      [...input.tasks],
      input.runs.map((each) => ({ ...each })),
      reproduction,
    );
  }

  isPatternTask(taskId: TaskId): boolean {
    return this.tasks.some((each) => each.equals(taskId));
  }

  reproducedAs(reproduction: PatternReproduction): PatternAim {
    return PatternAim.of({
      code: this.code,
      shows: this.shows,
      gate: this.gate,
      tasks: this.tasks,
      runs: this.runs,
      reproduction,
    });
  }

  // The seed must show it in at least half its replays of the pattern's tasks; a conditional signal, also above the other tasks.
  get failureKind(): PatternFailureKind | null {
    const found = this.reproduction;

    if (found === null) {
      return null;
    }
    if (found.scored === 0) {
      return 'unmeasured';
    }

    const recurs = found.shown * 2 >= found.scored && found.shown > 0;
    const aboveBase =
      this.gate !== 'conditional' ||
      rateOf(found.shown, found.scored) >
        rateOf(found.otherShown, found.otherScored);

    return recurs && aboveBase ? 'task-bound' : 'rate';
  }
}
