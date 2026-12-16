import { repeatsByOriginal } from '@replays/domain/services/replay-results';
import type { EntryOutcome } from '@replays/domain/value-objects/replay-outcome.vo';
import type { SearchObjective } from '@replays/domain/value-objects/search-objective';

export const OBSERVABILITY_CUT = 0.3;

export const OBSERVED_MEASURES = [
  'tool-errors',
  'steps',
  'failed-step-share',
] as const;

export type ObservedMeasure = (typeof OBSERVED_MEASURES)[number];

const MIN_SEED: Readonly<Record<ObservedMeasure, number>> = {
  'tool-errors': 3,
  steps: 1,
  'failed-step-share': 0.05,
};

// A share is compared as its mean over the tasks, a count as its sum.
const AVERAGED: ReadonlySet<ObservedMeasure> = new Set(['failed-step-share']);

const ROUNDING = 1e-9;

export interface ObservedChange {
  readonly measure: ObservedMeasure;
  readonly tasks: number;
  // Over the tasks both replayed, each task as the mean of its repeats.
  readonly seed: number;
  readonly candidate: number;
  readonly cut: boolean;
}

export interface ObservabilityCheck {
  readonly changes: readonly ObservedChange[];
  // Null when no task both measured was judged on both sides.
  readonly outcomeUnchanged: boolean | null;
  readonly flagged: boolean;
}

type Measured = (each: EntryOutcome) => number | null;

const MEASURES: Readonly<Record<ObservedMeasure, Measured>> = {
  'tool-errors': (each) => each.measures?.errors ?? null,
  steps: (each) => each.measures?.steps ?? null,
  'failed-step-share': (each) => {
    const errors = each.measures?.errors ?? null;
    const steps = each.measures?.steps ?? null;

    return errors === null || steps === null || steps === 0
      ? null
      : errors / steps;
  },
};

const mean = (values: readonly number[]): number | null =>
  values.length === 0
    ? null
    : values.reduce((sum, each) => sum + each, 0) / values.length;

const perTask = (
  entries: readonly EntryOutcome[],
  value: (each: EntryOutcome) => number | null,
): ReadonlyMap<string, number> =>
  new Map(
    [...repeatsByOriginal(entries.filter((each) => each.hasEnded))].flatMap(
      ([original, repeats]) => {
        const shown = mean(
          repeats.flatMap((each) => {
            const one = value(each);

            return one === null ? [] : [one];
          }),
        );

        return shown === null ? [] : [[original, shown] as const];
      },
    ),
  );

interface Paired {
  readonly originals: readonly string[];
  readonly candidate: number;
  readonly seed: number;
}

const pairedTotals = (
  candidate: ReadonlyMap<string, number>,
  seed: ReadonlyMap<string, number>,
  among: ReadonlySet<string> | null = null,
): Paired =>
  [...candidate].reduce<Paired>(
    (totals, [original, value]) => {
      const before = seed.get(original);

      return before === undefined || (among !== null && !among.has(original))
        ? totals
        : {
            originals: [...totals.originals, original],
            candidate: totals.candidate + value,
            seed: totals.seed + before,
          };
    },
    { originals: [], candidate: 0, seed: 0 },
  );

const succeeded = (each: EntryOutcome): number | null =>
  each.concluded && each.succeeded !== null ? (each.succeeded ? 1 : 0) : null;

const changeOf = (
  measure: ObservedMeasure,
  candidate: readonly EntryOutcome[],
  seed: readonly EntryOutcome[],
): (ObservedChange & { readonly originals: readonly string[] }) | null => {
  const totals = pairedTotals(
    perTask(candidate, MEASURES[measure]),
    perTask(seed, MEASURES[measure]),
  );

  const tasks = totals.originals.length;
  const per = AVERAGED.has(measure) ? tasks : 1;
  const seedValue = totals.seed / per;
  const candidateValue = totals.candidate / per;

  return tasks === 0
    ? null
    : {
        measure,
        originals: totals.originals,
        tasks,
        seed: seedValue,
        candidate: candidateValue,
        cut:
          seedValue >= MIN_SEED[measure] &&
          candidateValue < seedValue * (1 - OBSERVABILITY_CUT) - ROUNDING,
      };
};

// A cost search aims at fewer steps, and fewer steps bring fewer errors, so it watches the share of steps that fail.
const WATCHED: Readonly<Record<SearchObjective, readonly ObservedMeasure[]>> = {
  success: ['tool-errors', 'steps'],
  cost: ['failed-step-share'],
  // A pattern fix cuts its own failing calls; one that cuts far more without succeeding more often cannot pass on the pattern alone (design §3 step 2).
  pattern: ['tool-errors', 'steps'],
};

/** A candidate whose replays show far fewer tool errors or steps than the seed's on the same tasks, while it succeeds no more often, may hide the failures rather than fix them. */
export const observabilityOf = (input: {
  readonly candidate: readonly EntryOutcome[];
  readonly seed: readonly EntryOutcome[];
  readonly objective: SearchObjective;
  // A pattern whose signal is a failing tool call is fixed by fewer tool errors: the gate measures that cut, so the guard does not count it as hiding.
  readonly signalCountsToolErrors?: boolean;
  // It only removes skills or tools its pattern proved no run used, so fewer errors or steps cannot be a failure it hid: the guard measures but flags nothing (R11-P2-70).
  readonly removesOnlyUnused?: boolean;
}): ObservabilityCheck | null => {
  const watched = WATCHED[input.objective].filter(
    (measure) => !(input.signalCountsToolErrors && measure === 'tool-errors'),
  );
  const changes = watched.flatMap((measure) => {
    const change = changeOf(measure, input.candidate, input.seed);

    return change ? [change] : [];
  });

  if (changes.length === 0) {
    return null;
  }

  const outcomes = pairedTotals(
    perTask(input.candidate, succeeded),
    perTask(input.seed, succeeded),
    new Set(changes.flatMap((each) => each.originals)),
  );
  const outcomeUnchanged =
    outcomes.originals.length === 0
      ? null
      : outcomes.candidate <= outcomes.seed + ROUNDING;

  return {
    changes: changes.map(({ originals: _, ...change }) => change),
    outcomeUnchanged,
    flagged:
      input.removesOnlyUnused !== true &&
      outcomeUnchanged === true &&
      changes.some((each) => each.cut),
  };
};
