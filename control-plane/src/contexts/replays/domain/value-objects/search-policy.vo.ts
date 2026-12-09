import { Money } from '@replays/domain/value-objects/money.vo';
import { SearchAgent } from '@replays/domain/value-objects/search-agent.vo';
import {
  DEFAULT_GATE_TASKS,
  DEFAULT_GATE_WAIT_DAYS,
} from '@replays/domain/value-objects/search-gate.vo';
import type { SearchObjective } from '@replays/domain/value-objects/search-objective';
import { canaryMonthlyCeilingOf } from '@shared-kernel/domain/sized-search-month';

export const DEFAULT_CATASTROPHE_MARGIN = 0.25;

export class SearchPolicy {
  private constructor(
    readonly enabled: boolean,
    // Null when Spotlight sizes it from the line's live spend.
    readonly monthlyCeiling: Money | null,
    readonly canaryMonthlyCeiling: Money,
    readonly ceiling: Money,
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
}
