import { createContext, Script } from 'node:vm';

import type { ASTNode } from '@marcbachmann/cel-js';
import {
  areSanitized,
  type CelVariables,
  withReservedNames,
} from '@platform/expressions/cel-variables';
import {
  EvaluationBudget,
  workedMsSince,
} from '@platform/expressions/evaluation-budget';
import {
  limitAnswer,
  limitCalls,
} from '@platform/expressions/expression-reach';
import {
  ExpressionStoppedError,
  ReservedNameError,
  TooLargeToReadError,
} from '@platform/expressions/expression.errors';
import { isQuick } from '@platform/expressions/quick-expression';
import { fieldOf } from '@platform/json/field-of';

export interface Evaluator {
  (against: CelVariables): unknown;
  readonly ast: ASTNode;
}

const LIMIT_MS = 100;

const LIMIT_AFTER_A_STOP_MS = 20;

const REMEMBERED_FOR_MS = 10 * 60_000;

const SHORTEST_MS = 1;

const QUICK_MS = 1;

type Outcome =
  | { readonly kind: 'read'; readonly read: unknown }
  | { readonly kind: 'threw'; readonly error: unknown }
  | { readonly kind: 'stopped'; readonly workedMs: number };

// Node stops only what a script calls. The script does nothing else, so all values are made outside its context.
const context: { run?: () => void } = {};

createContext(context);

const RUN = new Script('run()');

const outcomeWithin = (ms: number, work: () => unknown): Outcome => {
  const worked = process.threadCpuUsage();
  const ended: { outcome: Outcome | null } = { outcome: null };

  context.run = () => {
    try {
      ended.outcome = { kind: 'read', read: work() };
    } catch (error) {
      ended.outcome = { kind: 'threw', error };
    }
  };

  try {
    RUN.runInContext(context, { timeout: ms, displayErrors: false });
  } catch (error) {
    if (fieldOf(error, 'code') !== 'ERR_SCRIPT_EXECUTION_TIMEOUT') {
      throw error;
    }
  } finally {
    context.run = undefined;
  }

  // On a busy machine the stop can come after the work has ended.
  return ended.outcome ?? { kind: 'stopped', workedMs: workedMsSince(worked) };
};

// What the runtime says where a text, a list or a call within a call has no room.
const NO_ROOM =
  /^(?:Invalid (?:string|array|typed array) length|Array buffer allocation failed|Maximum call stack size exceeded|(?:Map|Set) maximum size exceeded)/;

const stopIn = (error: unknown): ExpressionStoppedError | null => {
  if (error instanceof TooLargeToReadError) {
    return ExpressionStoppedError.tooLarge(
      `reads a JSON text in which ${error.message}`,
    );
  }

  if (error instanceof ReservedNameError) {
    return ExpressionStoppedError.unreadable(
      `reads a JSON text in which ${error.message}`,
    );
  }

  return error instanceof RangeError && NO_ROOM.test(error.message)
    ? ExpressionStoppedError.tooLarge('needs more room than it may have')
    : null;
};

/** An expression that is stopped when it takes too long, and has less time for a while after that. */
export class LimitedEvaluation {
  #evaluator: Evaluator;

  #lessUntil = Number.NEGATIVE_INFINITY;

  // A limit costs Node a thread for each evaluation, many times what most expressions take.
  readonly #quick: boolean;

  readonly #parse: () => Evaluator;

  constructor(
    parse: () => Evaluator,
    private readonly location: string,
    private readonly now = () => performance.now(),
  ) {
    this.#parse = () => {
      const evaluator = parse();
      limitCalls(evaluator.ast);

      return evaluator;
    };
    this.#evaluator = this.#parse();
    this.#quick = isQuick(this.#evaluator.ast);
  }

  evaluate(against: CelVariables): unknown {
    const budget = EvaluationBudget.of(against);

    try {
      return withReservedNames(budget?.reservedNames ?? 'dropped', () =>
        this.#quick && areSanitized(against)
          ? this.quick(against, budget)
          : this.limited(against, budget),
      );
    } catch (thrown) {
      const error = stopIn(thrown) ?? thrown;

      if (error instanceof ExpressionStoppedError) {
        budget?.stopped(this.location, error.message, error.code);
      }

      throw error;
    }
  }

  private quick(
    against: CelVariables,
    budget: EvaluationBudget | null,
  ): unknown {
    this.withinMs(budget, LIMIT_MS);

    const from = performance.now();

    try {
      const read = this.#evaluator(against);

      // Only a text can be more than what was sanitized.
      if (typeof read === 'string') {
        limitAnswer(read);
      }

      return read;
    } finally {
      const tookMs = performance.now() - from;
      // It takes few steps, so more than this is waiting.
      budget?.spend({ workedMs: Math.min(tookMs, QUICK_MS), tookMs });
    }
  }

  private limited(
    against: CelVariables,
    budget: EvaluationBudget | null,
  ): unknown {
    const remembered = this.now() < this.#lessUntil;
    const limit = remembered ? LIMIT_AFTER_A_STOP_MS : LIMIT_MS;
    const within = this.withinMs(budget, limit);
    const from = performance.now();
    const worked = process.threadCpuUsage();
    const outcome = this.outcome(against, within);

    // The limit itself has a cost too, more than most expressions.
    budget?.spend({
      workedMs: workedMsSince(worked),
      tookMs: performance.now() - from,
    });

    switch (outcome.kind) {
      case 'read':
        return outcome.read;
      case 'threw':
        throw outcome.error;
      case 'stopped':
        if (within === limit) {
          this.#lessUntil = this.now() + REMEMBERED_FOR_MS;
        }

        throw ExpressionStoppedError.tookTooLong(remembered);
    }
  }

  private withinMs(budget: EvaluationBudget | null, limit: number): number {
    const within = Math.ceil(Math.min(limit, budget?.leftMs ?? limit));

    if (within < SHORTEST_MS) {
      throw ExpressionStoppedError.tookTooLong();
    }

    return within;
  }

  private outcome(against: CelVariables, within: number): Outcome {
    const first = this.tried(against, within);

    // Stopped while the machine did other work: 8 of 411,000 evaluations of a few microseconds were, with four times as much to do as it has processors.
    return first.kind === 'stopped' && first.workedMs < within / 2
      ? this.tried(against, within)
      : first;
  }

  private tried(against: CelVariables, within: number): Outcome {
    const outcome = outcomeWithin(within, () => {
      const read = this.#evaluator(against);
      limitAnswer(read);

      return read;
    });

    if (outcome.kind === 'stopped') {
      // What was stopped may be half done, so nothing of it is used again.
      this.#evaluator = this.#parse();
    }

    return outcome;
  }
}
