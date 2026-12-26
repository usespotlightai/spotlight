import {
  type CelVariables,
  type ReservedNames,
  withReservedNames,
} from '@platform/expressions/cel-variables';
import type { ExpressionStoppedError } from '@platform/expressions/expression.errors';

const BUDGET: unique symbol = Symbol('evaluation budget');

/** What a delivery, a poll or a call of a tool may take for its expressions and for our own reading around them. */
const BUDGET_MS = 500;

/** On the clock it may take more, so that a thread that has to wait for others does not use it up by waiting. */
const CLOCK_TIMES = 20;

/** The processor time of this thread since then. On the clock, also waiting for other threads would count as work. */
export const workedMsSince = (from: NodeJS.CpuUsage): number => {
  const { user, system } = process.threadCpuUsage(from);

  return (user + system) / 1000;
};

export interface Spent {
  readonly workedMs: number;
  readonly tookMs: number;
}

export interface Unanswered {
  /** Where the expression is written. */
  readonly location: string;
  readonly reason: string;
}

/**
 * The time that one piece of work has for its expressions and for what Spotlight itself does with their values. It goes
 * with the variables they read, also into copies of them. Nothing can stop a thread from outside in the middle of a
 * step, so whoever works in many steps asks between them whether it is used up, and each single step has a limit on its size.
 */
export class EvaluationBudget {
  readonly #unanswered = new Map<string, Unanswered>();

  readonly #parent: EvaluationBudget | null;

  #tooLarge = false;

  #unreadable = false;

  #workLeftMs: number;

  #clockLeftMs: number;

  /** Whether names that no expression can read are dropped, or refuse the expression that reads them. */
  readonly reservedNames: ReservedNames;

  constructor(
    ms = BUDGET_MS,
    parent: EvaluationBudget | null = null,
    reservedNames: ReservedNames = parent?.reservedNames ?? 'dropped',
  ) {
    this.reservedNames = reservedNames;
    this.#workLeftMs = ms;
    this.#clockLeftMs = ms * CLOCK_TIMES;
    this.#parent = parent;
  }

  static refusingReservedNames(): EvaluationBudget {
    return new EvaluationBudget(BUDGET_MS, null, 'refused');
  }

  static of(against: CelVariables): EvaluationBudget | null {
    const budget: unknown = Reflect.get(against, BUDGET);

    return budget instanceof EvaluationBudget ? budget : null;
  }

  /** The variables with the same budget, and a count of its own of what had no answer. */
  static apart(against: CelVariables): {
    readonly against: CelVariables;
    readonly budget: EvaluationBudget;
  } {
    const budget = new EvaluationBudget(
      Number.POSITIVE_INFINITY,
      EvaluationBudget.of(against),
    );

    return { against: { ...against, ...budget.asVariable }, budget };
  }

  get asVariable(): { readonly [BUDGET]: EvaluationBudget } {
    return { [BUDGET]: this };
  }

  get leftMs(): number {
    return Math.min(
      this.#workLeftMs,
      this.#clockLeftMs,
      this.#parent?.leftMs ?? Number.POSITIVE_INFINITY,
    );
  }

  get isUsedUp(): boolean {
    return this.leftMs <= 0;
  }

  /** Does what is no expression but belongs to the same piece of work, and spends the time of it. */
  during<T>(work: () => T): T {
    const from = performance.now();
    const worked = process.threadCpuUsage();

    try {
      return withReservedNames(this.reservedNames, work);
    } finally {
      this.spend({
        workedMs: workedMsSince(worked),
        tookMs: performance.now() - from,
      });
    }
  }

  /** Whether an expression had no answer because of a size. */
  get wasTooLarge(): boolean {
    return this.#tooLarge;
  }

  /** Whether an expression had no answer because of a name it cannot read. */
  get wasUnreadable(): boolean {
    return this.#unreadable;
  }

  /** The expressions that had no answer because of their time, their size or what they cannot read. */
  get unanswered(): readonly Unanswered[] {
    return [...this.#unanswered.values()];
  }

  get allAnswered(): boolean {
    return this.#unanswered.size === 0;
  }

  spend({ workedMs, tookMs }: Spent): void {
    this.#workLeftMs -= workedMs;
    this.#clockLeftMs -= tookMs;
    this.#parent?.spend({ workedMs, tookMs });
  }

  stopped(
    location: string,
    reason: string,
    code: ExpressionStoppedError['code'] = 'took_too_long',
  ): void {
    this.#tooLarge ||= code === 'too_large';
    this.#unreadable ||= code === 'unreadable';

    if (!this.#unanswered.has(location)) {
      this.#unanswered.set(location, { location, reason });
    }
    this.#parent?.stopped(location, reason, code);
  }
}
