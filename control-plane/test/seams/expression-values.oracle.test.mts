// What a checked expression reads as, for any values of the declared types.
//
//   task.line + "a"    // → a string, and that text
//   task.points / issue.size    // → an int, or no reading where the size is 0
//
// expression-terms.ts builds the expressions, with what each reads as by the CEL language definition.
import { CelExpressionEngine } from '@platform/expressions/cel-expression.engine';
import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles';

import { readBy, SCOPE } from './expression-readings';
import {
  every,
  LEAVES,
  NAMED,
  over,
  readingOf,
  samplesOf,
  type Term,
  VALUES,
  variablesOf,
} from './expression-terms';
import { noting, saying, seen } from './histories';

const engine = new CelExpressionEngine();

const ONCE = over(LEAVES, LEAVES);
const TWICE = [
  over(samplesOf(ONCE), LEAVES),
  over(LEAVES, samplesOf(ONCE)),
] as const;
const THRICE = [
  over(samplesOf(TWICE[0]), LEAVES),
  over(LEAVES, samplesOf(TWICE[1])),
] as const;

const TERMS: ReadonlyMap<string, Term> = new Map(
  [LEAVES, ONCE, ...TWICE, ...THRICE]
    .flatMap(every)
    .map((each) => [each.source, each]),
);

// Its readings with each set of values, but for those where the library is known to differ.
const settledFor = (source: string) => {
  const each = TERMS.get(source);

  return NAMED.flatMap((named) => {
    const reading = each ? readingOf(each, VALUES[named]) : null;

    return reading === null ? [] : [{ named, reading }];
  });
};

oracleProperty({
  id: 'expression-values',
  law: {
    statement:
      'An expression that uses each operator on the types it is for passes the check, which names its type. Then it reads as the value of that type that the CEL language gives it, whatever the values are. It fails only on a value: a key or an item that is not there, a division by zero, a number too large, or a text that is no number. It never fails on a type.',
    authority:
      "The CEL language definition (github.com/google/cel-spec, langdef.md), which the engine says it evaluates. That a checked expression fails only on values is what the check is for: expression.spec.ts, 'rejects one that could never evaluate'.",
    limits:
      'Operators up to three deep, over three sets of values. Maps hold strings only, and lists hold strings, ints and doubles. How a double is written as text is the code\'s own. Left out are readings where the library under the engine is known to differ from the language: int(""), an item of a list joined to an empty list, a list with NaN compared with itself, and an int past 64 bits after a negation, a division or a conversion from a double.',
  },
  owns: [
    'src/platform/expressions/cel-expression.engine.ts#CelExpressionEngine.check',
    'src/platform/expressions/cel-expression.engine.ts#CelExpressionEngine.compile',
    'src/platform/expressions/cel-expression.engine.ts#withFunctions',
  ],
  histories: [...TERMS.keys()],
  label: (source) => source,
  model: (source) => ({
    check: { valid: true, type: TERMS.get(source)?.type },
    readings: settledFor(source),
  }),
  driver: noting((source, observe) => {
    const expression = engine.compile(source);

    observe('check', engine.check(source, SCOPE));
    observe(
      'readings',
      settledFor(source).map(({ named }) => ({
        named,
        reading: readBy(expression, variablesOf(VALUES[named])),
      })),
    );
  }),
  check: (_history, observations, expected): Verdict =>
    differs('error', 'no errors', seen(observations, 'error'), null) ??
    differs(
      'check',
      'it checks, with its type',
      seen(observations, 'check'),
      expected.check,
    ) ??
    differs(
      'readings',
      'it reads as the language says',
      seen(observations, 'readings'),
      expected.readings,
    ) ??
    pass,
  calibrations: [
    {
      name: 'it has another type',
      law: 'it checks, with its type',
      history: { enumerated: 0 },
      corrupt: saying('check', { valid: true, type: 'int' }),
    },
    {
      name: 'it fails on a type',
      law: 'it reads as the language says',
      history: { enumerated: 0 },
      corrupt: saying('readings', [
        { named: 'usual', reading: { failsWith: 'no_such_overload' } },
      ]),
    },
  ],
});
