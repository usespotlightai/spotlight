import { InvalidMoneyError } from '@replays/domain/exceptions/invalid-money.error';
import { InvalidSearchError } from '@replays/domain/exceptions/invalid-search.error';
import type { HeldOutSplit } from '@replays/domain/value-objects/held-out-split.vo';
import { Money } from '@replays/domain/value-objects/money.vo';
import {
  baselineRepeatsFor,
  MAX_REPEATS,
} from '@replays/domain/value-objects/replay-repeats';
import { RUN_HEADROOM } from '@replays/domain/value-objects/run-headroom';

export const MAX_ITERATIONS = 10;

export const MAX_PER_ITERATION = 5;

export const MAX_CONCURRENCY = 10;

export const SEARCH_CONCURRENCY = 4;

const AUTOMATIC_ITERATIONS = 3;

const AUTOMATIC_PER_ITERATION = 2;

const AGENT_SLACK = { parts: 1, of: 10 } as const;

const MIN_RUN = 0.01;

export interface SearchCeilingSplit {
  readonly perRun: Money;
  readonly seed: Money;
  readonly seedReplay: Money;
  // The most a calibrating seed may take for its calibration: its share and the answer's.
  readonly seedCalibration: Money;
  readonly oracle: Money;
  readonly searchReplay: Money;
  readonly heldOutReplay: Money;
  readonly heldOutReserve: Money;
  readonly agentRuns: Money;
  readonly agentRun: Money;
  readonly iteration: Money;
}

// What a search plans: its iterations, and the candidates each proposes.
export interface SearchPlan {
  readonly iterations: number;
  readonly perIteration: number;
}

const counted = (value: number, max: number, what: string, min = 1): number => {
  if (!Number.isInteger(value) || value < min || value > max) {
    throw new InvalidSearchError(`${what} must be from ${min} to ${max}`);
  }

  return value;
};

// The ceiling covers runs and judging them (R10-21): judgingPart is the part of it kept for judging the replay runs, and the rest is what runs spend.
export class SearchBudget {
  private constructor(
    readonly iterations: number,
    readonly perIteration: number,
    readonly ceiling: Money,
    readonly concurrency: number,
    readonly repeats: number,
    readonly agentRuns: boolean,
    readonly judgingPart: Money,
    // The larger plan its policy asked for, when its month sized it down to this one (R11-P3-31).
    readonly sizedFrom: SearchPlan | null = null,
  ) {
    if (
      sizedFrom &&
      (sizedFrom.iterations < iterations ||
        sizedFrom.perIteration < perIteration ||
        (sizedFrom.iterations === iterations &&
          sizedFrom.perIteration === perIteration))
    ) {
      throw new InvalidSearchError(
        'a search is sized down only from a larger plan',
      );
    }
    if (
      !judgingPart.sameCurrencyAs(ceiling) ||
      !judgingPart.isWithin(ceiling)
    ) {
      throw new InvalidMoneyError(
        'kept for judging must be within the ceiling, in its currency',
      );
    }
  }

  static of(input: {
    iterations: number;
    perIteration: number;
    ceiling: Money;
    concurrency?: number;
    repeats?: number;
    agentRuns?: boolean;
    judgingPart?: Money;
    sizedFrom?: SearchPlan | null;
  }): SearchBudget {
    const ceiling = Money.ceiling(input.ceiling.amount, input.ceiling.currency);
    const { sizedFrom } = input;

    return new SearchBudget(
      counted(input.iterations, MAX_ITERATIONS, 'iterations'),
      counted(
        input.perIteration,
        MAX_PER_ITERATION,
        'candidates per iteration',
      ),
      ceiling,
      counted(
        input.concurrency ?? SEARCH_CONCURRENCY,
        MAX_CONCURRENCY,
        'concurrency',
      ),
      counted(input.repeats ?? 1, MAX_REPEATS, 'repeats'),
      input.agentRuns ?? true,
      input.judgingPart ?? Money.none(ceiling.currency),
      sizedFrom
        ? {
            iterations: counted(
              sizedFrom.iterations,
              MAX_ITERATIONS,
              'iterations sized down from',
            ),
            perIteration: counted(
              sizedFrom.perIteration,
              MAX_PER_ITERATION,
              'candidates per iteration sized down from',
            ),
          }
        : null,
    );
  }

  static automatic(input: {
    ceiling: Money;
    iterations: number | null;
    repeats: number | null;
    perIteration?: number | null;
  }): SearchBudget {
    return SearchBudget.of({
      iterations: input.iterations ?? AUTOMATIC_ITERATIONS,
      perIteration: input.perIteration ?? AUTOMATIC_PER_ITERATION,
      ceiling: input.ceiling,
      ...(input.repeats === null ? {} : { repeats: input.repeats }),
    });
  }

  static agentless(input: {
    ceiling: Money;
    repeats: number | null;
  }): SearchBudget {
    return SearchBudget.of({
      iterations: 1,
      perIteration: AUTOMATIC_PER_ITERATION,
      ceiling: input.ceiling,
      ...(input.repeats === null ? {} : { repeats: input.repeats }),
      agentRuns: false,
    });
  }

  // Fewer candidates per iteration, at most the current, at the same ceiling.
  withPerIteration(perIteration: number): SearchBudget {
    return this.sizedTo({
      iterations: this.iterations,
      perIteration: counted(
        perIteration,
        this.perIteration,
        'candidates per iteration',
      ),
    });
  }

  // Fewer iterations, at most the current, at the same ceiling.
  withIterations(iterations: number): SearchBudget {
    return this.sizedTo({
      iterations: counted(iterations, this.iterations, 'iterations'),
      perIteration: this.perIteration,
    });
  }

  // A smaller plan remembers the one first asked for.
  private sizedTo(plan: SearchPlan): SearchBudget {
    const from = this.sizedFrom ?? {
      iterations: this.iterations,
      perIteration: this.perIteration,
    };
    const smaller =
      plan.iterations < from.iterations ||
      plan.perIteration < from.perIteration;

    return new SearchBudget(
      plan.iterations,
      plan.perIteration,
      this.ceiling,
      this.concurrency,
      this.repeats,
      this.agentRuns,
      this.judgingPart,
      smaller ? from : null,
    );
  }

  // A raised ceiling keeps the same share of it for judging.
  withCeiling(ceiling: Money): SearchBudget {
    const raised = Money.ceiling(ceiling.amount, ceiling.currency);

    return new SearchBudget(
      this.iterations,
      this.perIteration,
      raised,
      this.concurrency,
      this.repeats,
      this.agentRuns,
      Money.of(raised.amount * this.judgingShare, raised.currency),
      this.sizedFrom,
    );
  }

  // The same budget, keeping this part of its ceiling for judging its replay runs.
  keepingForJudging(judgingPart: Money): SearchBudget {
    return new SearchBudget(
      this.iterations,
      this.perIteration,
      this.ceiling,
      this.concurrency,
      this.repeats,
      this.agentRuns,
      judgingPart,
      this.sizedFrom,
    );
  }

  // What runs, the agent's and the replays', may spend: the ceiling but what it keeps for judging.
  get runCeiling(): Money {
    return this.judgingPart.leftUnder(this.ceiling);
  }

  get judgingShare(): number {
    return this.judgingPart.amount / this.ceiling.amount;
  }

  // The run ceiling that pays for these replay runs and keeps the agent's share beside them.
  runCeilingFor(replays: Money): Money {
    return this.agentRuns
      ? replays.scaledUp(AGENT_SLACK.of, AGENT_SLACK.of - AGENT_SLACK.parts)
      : replays;
  }

  // The share of the run ceiling that buys runs nobody judges: the agent's.
  get unjudgedShare(): number {
    return this.agentRuns ? AGENT_SLACK.parts / AGENT_SLACK.of : 0;
  }

  get seedRepeats(): number {
    return baselineRepeatsFor(this.repeats);
  }

  affords(split: HeldOutSplit, calibrates: boolean): boolean {
    try {
      this.splitCeiling(split, calibrates);
      return true;
    } catch (error) {
      if (error instanceof InvalidSearchError) {
        return false;
      }
      throw error;
    }
  }

  splitCeiling(split: HeldOutSplit, calibrates: boolean): SearchCeilingSplit {
    const seeded = split.runs * this.seedRepeats;
    const answered = calibrates ? seeded : 0;
    const searched = split.searched.length * this.repeats;
    const heldOut = split.heldOut.length * this.repeats;
    const k = this.perIteration;
    const margin = (runs: number) => Math.min(this.concurrency, runs);
    const slack = this.agentRuns ? AGENT_SLACK.parts : 0;
    const runCeiling = this.runCeiling;
    const agentRuns = runCeiling.scaled(slack, AGENT_SLACK.of);
    const pool = runCeiling.scaled(AGENT_SLACK.of - slack, AGENT_SLACK.of);
    const units =
      this.unitsFor(split.searched.length, split.heldOut.length) -
      split.runs * this.repeats -
      margin(split.runs * this.repeats) +
      seeded +
      margin(seeded) +
      answered +
      margin(answered);
    const perRun = pool.scaled(1, units);

    if (perRun.amount < MIN_RUN) {
      throw new InvalidSearchError(
        `ceiling must allow at least ${MIN_RUN} ${this.ceiling.currency} for each replay run. Please raise the ceiling, or lower the iterations or candidates per iteration`,
      );
    }

    const agentRun = agentRuns.scaled(1, this.iterations);
    const seed = perRun.scaled(seeded, 1);
    const oracle = perRun.scaled(answered, 1);
    const heldOutReserve = perRun.scaled(k * (heldOut + margin(heldOut)), 1);
    const iteration = perRun
      .scaled(k * (searched + margin(searched)), 1)
      .plus(agentRun);
    const seedRoom = perRun
      .scaled(margin(seeded), 1)
      .plus(oracle)
      .plus(heldOutReserve)
      .plus(iteration)
      .leftUnder(runCeiling);

    const seedReplay = seed.isWithin(seedRoom) ? seedRoom : seed;

    return {
      perRun,
      seed,
      seedReplay,
      seedCalibration: seedReplay.plus(oracle),
      oracle,
      searchReplay: perRun.scaled(searched, 1),
      heldOutReplay: perRun.scaled(heldOut, 1),
      heldOutReserve,
      agentRuns,
      agentRun,
      iteration,
    };
  }

  // What replaying these runs of a candidate costs, priced by a run of the live config.
  comparisonCost(perRun: Money, runs: number): Money {
    return this.repeatedCost(perRun, runs, this.repeats);
  }

  repeatedCost(perRun: Money, runs: number, repeats: number): Money {
    return perRun.scaled(RUN_HEADROOM.parts * repeats * runs, RUN_HEADROOM.of);
  }

  runsFundedBy(ceiling: Money, perRun: Money): number {
    const one = this.comparisonCost(perRun, 1).amount;

    return one > 0
      ? Math.floor(ceiling.amount / one + 1e-9)
      : Number.MAX_SAFE_INTEGER;
  }

  unitsFor(searchedRuns: number, heldOutRuns: number): number {
    const margin = (runs: number) => Math.min(this.concurrency, runs);
    const searched = searchedRuns * this.repeats;
    const heldOut = heldOutRuns * this.repeats;
    const total = searched + heldOut;
    const k = this.perIteration;

    return (
      total +
      margin(total) +
      this.iterations * k * (searched + margin(searched)) +
      k * (heldOut + margin(heldOut))
    );
  }

  allowsIteration(
    spent: Money,
    split: HeldOutSplit,
    calibrates: boolean,
  ): boolean {
    const ceilingSplit = this.splitCeiling(split, calibrates);

    return spent
      .plus(ceilingSplit.oracle)
      .plus(ceilingSplit.heldOutReserve)
      .plus(ceilingSplit.iteration)
      .isWithin(this.runCeiling);
  }

  equals(other: SearchBudget): boolean {
    return (
      this.iterations === other.iterations &&
      this.perIteration === other.perIteration &&
      this.ceiling.equals(other.ceiling) &&
      this.concurrency === other.concurrency &&
      this.repeats === other.repeats &&
      this.agentRuns === other.agentRuns &&
      this.judgingPart.equals(other.judgingPart)
    );
  }
}
