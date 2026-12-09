import { CeilingRaise } from '@replays/domain/value-objects/ceiling-raise.vo';
import { Money } from '@replays/domain/value-objects/money.vo';
import { SearchAgent } from '@replays/domain/value-objects/search-agent.vo';
import {
  DEFAULT_GATE_TASKS,
  DEFAULT_GATE_WAIT_DAYS,
} from '@replays/domain/value-objects/search-gate.vo';
import type { SearchObjective } from '@replays/domain/value-objects/search-objective';
import {
  canaryMonthlyCeilingOf,
  SIZED_SEARCH_MONTH,
} from '@shared-kernel/domain/sized-search-month';

export const DEFAULT_CATASTROPHE_MARGIN = 0.25;

export class SearchPolicy {
  private constructor(
    readonly enabled: boolean,
    // Null when Spotlight sizes it from the line's live spend.
    readonly monthlyCeiling: Money | null,
    readonly canaryMonthlyCeiling: Money,
    readonly ceiling: Money,
    // True when neither the station nor the line writes the ceiling: each search's is sized from its plan.
    readonly ceilingSized: boolean,
    // True when the station's own search block writes the ceiling.
    readonly ceilingOnStation: boolean,
    readonly periodMilliseconds: number,
    readonly onAlert: boolean,
    readonly cooldownMilliseconds: number,
    readonly agent: SearchAgent | null,
    readonly iterations: number | null,
    readonly repeats: number | null,
    readonly objective: SearchObjective | null,
    readonly requestsPerDay: number,
    // Gate (b): the most a candidate's success may drop on the control tasks before Spotlight declines it.
    readonly catastropheMargin: number,
    // Gate (a) of a pattern search: the new tasks it waits for, and for how many days at most.
    readonly gateTasks: number,
    readonly gateWaitDays: number,
  ) {}

  static of(input: {
    enabled: boolean;
    monthlyCeiling: number | null;
    canaryMonthlyCeiling?: number;
    currency: string;
    ceiling: number;
    ceilingSized?: boolean;
    ceilingOnStation?: boolean;
    periodMilliseconds: number;
    onAlert: boolean;
    cooldownMilliseconds: number;
    agent: {
      harness: string;
      model: string | null;
      effort: string | null;
    } | null;
    iterations: number | null;
    repeats: number | null;
    objective: SearchObjective | null;
    requestsPerDay: number;
    catastropheMargin?: number;
    gateTasks?: number;
    gateWaitDays?: number;
  }): SearchPolicy {
    return new SearchPolicy(
      input.enabled,
      input.monthlyCeiling === null
        ? null
        : Money.of(input.monthlyCeiling, input.currency),
      Money.of(
        input.canaryMonthlyCeiling ?? canaryMonthlyCeilingOf(input.ceiling),
        input.currency,
      ),
      Money.of(input.ceiling, input.currency),
      input.ceilingSized ?? false,
      input.ceilingOnStation ?? false,
      input.periodMilliseconds,
      input.onAlert,
      input.cooldownMilliseconds,
      input.agent && SearchAgent.of(input.agent),
      input.iterations,
      input.repeats,
      input.objective,
      input.requestsPerDay,
      input.catastropheMargin ?? DEFAULT_CATASTROPHE_MARGIN,
      input.gateTasks ?? DEFAULT_GATE_TASKS,
      input.gateWaitDays ?? DEFAULT_GATE_WAIT_DAYS,
    );
  }

  get currency(): string {
    return this.ceiling.currency;
  }

  // A canary holds up to the ceiling of the search that proposed its change, when that one was sized from its plan.
  canaryCeiling(searchCeiling: Money | null): Money {
    return this.ceilingSized && searchCeiling ? searchCeiling : this.ceiling;
  }

  // A written ceiling below what a search needs is raised where it is written; a sized one already fits.
  raiseTo(needed: Money): CeilingRaise | null {
    return this.ceilingSized
      ? null
      : CeilingRaise.of({
          ceiling: 'search',
          onStation: this.ceilingOnStation,
          written: this.ceiling,
          needed,
        });
  }

  // What one search may take of the month it draws from: a canary's proposals the canary month, others the line's.
  monthFor(provesOnCanary: boolean): Money {
    return provesOnCanary
      ? this.canaryMonthlyCeiling
      : (this.monthlyCeiling ??
          Money.of(SIZED_SEARCH_MONTH.least, this.currency));
  }
}
