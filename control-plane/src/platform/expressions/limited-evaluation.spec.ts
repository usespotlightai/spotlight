import { parse } from '@marcbachmann/cel-js';
import { CelExpressionEngine } from '@platform/expressions/cel-expression.engine';
import {
  EvaluationBudget,
  workedMsSince,
} from '@platform/expressions/evaluation-budget';
import {
  type Evaluator,
  LimitedEvaluation,
} from '@platform/expressions/limited-evaluation';
import {
  LINE_OF_WORDS,
  LONG_LINE,
} from '@platform/expressions/long-evaluation.fake-spec';
import { isTrue, required } from '@platform/expressions/readings';
import { describe, expect, it } from 'vitest';

const engine = new CelExpressionEngine();

// Leaves a busy machine much room.
const SOON_MS = 1_500;

const numbers = (many: number) => Array.from({ length: many }, (_, at) => at);

const LINES = `body.text.matches('${LINE_OF_WORDS}')`;

const longLine = { body: { text: LONG_LINE } };

const LONG: [string, string, Record<string, unknown>][] = [
  ['a pattern over a long line', LINES, longLine],
  [
    'a pattern over many blanks',
    "body.text.matches(' +$')",
    { body: { text: `${' '.repeat(100_000)}!` } },
  ],
  [
    'lists within lists',
    'body.items.exists(a, body.items.exists(b, body.items.exists(c, a + b + c < 0)))',
    { body: { items: numbers(512) } },
  ],
  [
    'long texts joined for each item',
    "body.items.exists(a, body.items.exists(b, (body.text + body.text).contains('b')))",
    { body: { items: numbers(512), text: 'a'.repeat(1_000_000) } },
  ],
];

const endless = (): Evaluator =>
  Object.assign(
    () => {
      for (;;) {
        // works until it is stopped
      }
    },
    { ast: parse(LINES).ast },
  );

const msOf = (work: () => void): number => {
  const from = performance.now();
  work();

  return performance.now() - from;
};

describe('an evaluation with a limit', () => {
  it.each(LONG)('stops %s', (_, source, against) => {
    const expression = engine.compile(source, { location: 'when' });

    expect(
      msOf(() => {
        expect(() => required(expression, against)).toThrow(
          'when: took too long',
        );
      }),
    ).toBeLessThan(SOON_MS);
  });

  it('stops also what takes few steps where nobody has sanitized what it reads', () => {
    const body = {
      get slow() {
        return endless()({});
      },
    };

    expect(() =>
      required(engine.compile('body.slow == 1', { location: 'when' }), {
        body,
      }),
    ).toThrow('when: took too long');
  });

  it('reads as before after it was stopped', () => {
    const expression = engine.compile(LINES);

    expect(isTrue(expression, longLine)).toBe(false);
    expect(isTrue(expression, { body: { text: 'words' } })).toBe(true);
    expect(isTrue(expression, { body: { text: 'words.' } })).toBe(false);
  });

  it.each([
    ["timestamp('2026-01-01T00:00:00Z')", Date],
    ['[1, 2]', Array],
    ["b'a'", Uint8Array],
  ])('answers %s as a value of its own kind', (source, kind) => {
    expect(engine.compile(source).evaluate({})).toBeInstanceOf(kind);
  });

  it('passes on an error of the expression as it was thrown', () => {
    expect(() => engine.compile('body.a.b').evaluate({ body: {} })).toThrow(
      'No such key: a',
    );
  });

  it('tries again what was stopped without having worked', () => {
    let tries = 0;
    const evaluation = new LimitedEvaluation(
      () =>
        Object.assign(
          () => {
            tries += 1;

            if (tries === 1) {
              Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 400);
            }

            return 'read';
          },
          { ast: parse(LINES).ast },
        ),
      'when',
    );

    expect(evaluation.evaluate({})).toBe('read');
    expect(tries).toBe(2);
  });

  it('gives an expression that was stopped less time for ten minutes', () => {
    let now = 0;
    const evaluation = new LimitedEvaluation(
      () => endless(),
      'when',
      () => now,
    );
    const reasonAt = (ms: number): string => {
      now = ms;

      try {
        evaluation.evaluate({});
      } catch (error) {
        return error instanceof Error ? error.message : '';
      }

      return 'read';
    };
    const LESS =
      'took too long, with less time than usual because it was stopped in the last ten minutes';

    expect(reasonAt(0)).toBe('took too long');
    expect(reasonAt(1)).toBe(LESS);
    // Each stop counts from the time it happens.
    expect(reasonAt(10 * 60_000)).toBe(LESS);
    expect(reasonAt(20 * 60_000)).toBe('took too long');
  });
});

describe('an evaluation that needs too much room', () => {
  const failing = (error: Error) => {
    const budget = new EvaluationBudget();
    const evaluation = new LimitedEvaluation(
      () =>
        Object.assign(
          () => {
            throw error;
          },
          { ast: parse(LINES).ast },
        ),
      'when',
    );

    expect(() => evaluation.evaluate(budget.asVariable)).toThrow(Error);

    return budget;
  };

  it('counts as stopped, and not as an expression that is wrong', () => {
    const budget = failing(new RangeError('Invalid string length'));

    expect(budget.unanswered).toEqual([
      { location: 'when', reason: 'needs more room than it may have' },
    ]);
    expect(budget.wasTooLarge).toBe(true);
    expect(
      failing(new RangeError('Invalid time zone specified')).allAnswered,
    ).toBe(true);
  });
});

describe('a budget', () => {
  it('counts also what is no expression, and says when it is used up', () => {
    const budget = new EvaluationBudget(20);

    expect(budget.isUsedUp).toBe(false);
    expect(
      budget.during(() => {
        const from = process.threadCpuUsage();
        while (workedMsSince(from) < 25) {
          // works
        }

        return 'read';
      }),
    ).toBe('read');
    expect(budget.isUsedUp).toBe(true);
  });

  it('fails every further expression at once when it is used up', () => {
    const budget = new EvaluationBudget(150);
    const against = { ...budget.asVariable, ...longLine };
    const slow = engine.compile(LINES, { location: 'events[0].when' });
    const quick = engine.compile('1 == 1', { location: 'events[1].when' });

    expect(isTrue(quick, against)).toBe(true);
    expect(
      msOf(() => {
        for (const _ of numbers(512)) {
          isTrue(slow, against);
        }
      }),
    ).toBeLessThan(SOON_MS);
    expect(isTrue(quick, against)).toBe(false);
    expect(budget.unanswered).toEqual([
      { location: 'events[0].when', reason: 'took too long' },
      { location: 'events[1].when', reason: 'took too long' },
    ]);
  });

  it('goes with the variables into what is made of them', () => {
    const budget = new EvaluationBudget(0);
    const against = { ...budget.asVariable, body: {} };

    expect(() =>
      required(engine.compile('item == 1'), { ...against, item: 1 }),
    ).toThrow('took too long');
  });

  it('is not used up by many ordinary expressions', () => {
    const budget = new EvaluationBudget(500);
    const ordinary = engine.compile("item.name.contains('bug') && item.id > 3");

    for (const id of numbers(1_000)) {
      isTrue(ordinary, { ...budget.asVariable, item: { id, name: 'bug' } });
    }

    expect(budget.unanswered).toEqual([]);
  });

  it('leaves the budget of another piece of work alone', () => {
    const [one, other] = [new EvaluationBudget(20), new EvaluationBudget(20)];
    const quick = engine.compile('1 == 1');

    one.spend({ workedMs: 20, tookMs: 20 });

    expect(isTrue(quick, one.asVariable)).toBe(false);
    expect(isTrue(quick, other.asVariable)).toBe(true);
  });

  it('counts what the limit itself costs', () => {
    const budget = new EvaluationBudget(50);
    const cheap = engine.compile("item.contains('b')");
    let read = 0;

    while (budget.allAnswered && read < 100_000) {
      isTrue(cheap, { ...budget.asVariable, item: 'a' });
      read += 1;
    }

    expect(read).toBeLessThan(100_000);
  });

  it('has more time on the clock than for work, as a thread can wait for others', () => {
    const budget = new EvaluationBudget(500);

    budget.spend({ workedMs: 1, tookMs: 600 });
    expect(budget.leftMs).toBe(499);

    budget.spend({ workedMs: 1, tookMs: 9_400 });
    expect(budget.leftMs).toBe(0);
  });

  it('counts for one piece of work what it could not answer, and spends the time of all', () => {
    const budget = new EvaluationBudget(500);
    const one = EvaluationBudget.apart(budget.asVariable);
    const other = EvaluationBudget.apart(budget.asVariable);

    one.budget.stopped('when', 'took too long');
    one.budget.spend({ workedMs: 200, tookMs: 200 });

    expect(other.budget.allAnswered).toBe(true);
    expect(other.budget.leftMs).toBe(300);
    expect(budget.unanswered).toEqual([
      { location: 'when', reason: 'took too long' },
    ]);
  });
});
