import type { CanaryMonth } from '@replays/domain/value-objects/canary-month';
import { CeilingRaise } from '@replays/domain/value-objects/ceiling-raise.vo';
import { Money } from '@replays/domain/value-objects/money.vo';
import { SearchAgent } from '@replays/domain/value-objects/search-agent.vo';
import {
  DEFAULT_GATE_TASKS,
  DEFAULT_GATE_WAIT_DAYS,
} from '@replays/domain/value-objects/search-gate.vo';
import type { SearchObjective } from '@replays/domain/value-objects/search-objective';
import type { SearchableField } from '@shared-kernel/domain/value-objects/searchable-field';

export const DEFAULT_CATASTROPHE_MARGIN = 0.25;

// A station still there whose searches are turned off, or that writes none.
export const searchesAreOff = (
  station: { readonly search: SearchPolicy | null } | null,
): boolean => station !== null && station.search?.enabled !== true;

export class SearchPolicy {
  private constructor(
    readonly enabled: boolean,
    // Null when Spotlight sizes it from the line's live spend.
    readonly monthlyCeiling: Money | null,
    readonly canaryMonth: CanaryMonth,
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
    // The fields its searches leave as their starting config has them.
    readonly keep: readonly SearchableField[],
  ) {}

  static of(input: {
    enabled: boolean;
    monthlyCeiling: number | null;
    // Null or left out: Spotlight sizes it.
    canaryMonthlyCeiling?: number | null;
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
    keep?: readonly SearchableField[];
  }): SearchPolicy {
    return new SearchPolicy(
      input.enabled,
      input.monthlyCeiling === null
        ? null
        : Money.of(input.monthlyCeiling, input.currency),
      input.canaryMonthlyCeiling === undefined ||
        input.canaryMonthlyCeiling === null
        ? { kind: 'sized' }
        : {
            kind: 'written',
            ceiling: Money.of(input.canaryMonthlyCeiling, input.currency),
          },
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
      input.keep ?? [],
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

  // The line's month raised to what a paused calibration's judging needs of it: a written monthly_ceiling raised, a sized one written.
  monthRaiseTo(needed: Money): CeilingRaise | null {
    return CeilingRaise.ofMonth({ written: this.monthlyCeiling, needed });
  }
}
