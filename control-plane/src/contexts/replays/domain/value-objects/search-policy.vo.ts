import { Money } from '@replays/domain/value-objects/money.vo';
import { SearchAgent } from '@replays/domain/value-objects/search-agent.vo';
import {
  DEFAULT_GATE_TASKS,
  DEFAULT_GATE_WAIT_DAYS,
} from '@replays/domain/value-objects/search-gate.vo';
import type { SearchObjective } from '@replays/domain/value-objects/search-objective';

export const DEFAULT_CATASTROPHE_MARGIN = 0.25;

export class SearchPolicy {
  private constructor(
    readonly enabled: boolean,
    readonly monthlyCeiling: Money,
    readonly ceiling: Money,
    readonly periodMilliseconds: number,
    readonly onAlert: boolean,
    readonly cooldownMilliseconds: number,
    readonly agent: SearchAgent | null,
    readonly iterations: number | null,
    readonly repeats: number | null,
    readonly objective: SearchObjective | null,
    readonly requestsPerDay: number,
    // Gate (b): the most a candidate's success may plausibly drop on the control tasks.
    readonly catastropheMargin: number,
    // Gate (a) of a pattern search: the new tasks it waits for, and for how many days at most.
    readonly gateTasks: number,
    readonly gateWaitDays: number,
  ) {}

  static of(input: {
    enabled: boolean;
    monthlyCeiling: number;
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
      Money.of(input.monthlyCeiling, input.currency),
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
}
