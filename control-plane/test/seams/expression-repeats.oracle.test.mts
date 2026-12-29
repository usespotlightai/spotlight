// Whether an expression that is compiled once reads the same however often it is read, whatever it read before.
//
//   read with a task that is done, with one that is not, and with the first again    // → true, false, true
import { CelExpressionEngine } from '@platform/expressions/cel-expression.engine';
import {
  type CelVariables,
  sanitizedForCel,
} from '@platform/expressions/cel-variables';
import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles';

import { readBy } from './expression-readings';
import {
  every,
  LEAVES,
  type Named,
  NAMED,
  over,
  type Reading,
  readingOf,
  samplesOf,
  VALUES,
  variablesOf,
} from './expression-terms';
import { noting, saying, seen, sequences } from './histories';

const engine = new CelExpressionEngine();

// A payload that nothing declares, in each set of values.
const BODIES: Readonly<Record<Named, unknown>> = {
  usual: {
    type: 'Issue',
    data: { state: { name: 'Done' }, labels: ['bug', 'web'], points: 3 },
    text: '{"value": "accept 2"}',
  },
  empty: {},
  extreme: {
    type: null,
    data: { state: 'Done', labels: [1, null], points: '3' },
    text: '{',
  },
};

const variables = (named: Named): CelVariables => ({
  ...variablesOf(VALUES[named]),
  body: sanitizedForCel(BODIES[named]),
});

type Told = { readonly value: unknown } | 'fails';

const NO: Told = 'fails';
const is = (value: unknown): Told => ({ value });

type Readings = Readonly<Record<Named, Told>>;

// What each reads as, by hand.
const OF_BODY: Readonly<Record<string, Readings>> = {
  'body.type': { usual: is('Issue'), empty: NO, extreme: is(null) },
  'body.type == "Issue"': { usual: is(true), empty: NO, extreme: is(false) },
  'has(body.type)': { usual: is(true), empty: is(false), extreme: is(true) },
  'has(body.type) && body.data.points == 3.0': {
    usual: is(true),
    empty: is(false),
    extreme: is(false),
  },
  'body.data.state.name + "!"': {
    usual: is('Done!'),
    empty: NO,
    extreme: NO,
  },
  'body.data.labels.exists(each, each == "web")': {
    usual: is(true),
    empty: NO,
    extreme: is(false),
  },
  'size(body.data.labels)': { usual: is(2n), empty: NO, extreme: is(2n) },
  'parseJson(body.text).value': {
    usual: is('accept 2'),
    empty: NO,
    extreme: NO,
  },
  'task.done && body.type == "Issue"': {
    usual: is(true),
    empty: is(false),
    extreme: is(false),
  },
};

// Whether a failure is on a value or a type does not matter here, only that it is the same one each time.
const told = (reading: ReturnType<typeof readBy> | Reading): Told =>
  typeof reading === 'object' && 'value' in reading ? reading : NO;

const OF_TASK = new Map(
  every(samplesOf(over(LEAVES, LEAVES))).flatMap((each) => {
    const [usual, empty, extreme] = NAMED.map((named) =>
      readingOf(each, VALUES[named]),
    );

    return usual === null || empty === null || extreme === null
      ? []
      : [
          [
            each.source,
            { usual: told(usual), empty: told(empty), extreme: told(extreme) },
          ] as const,
        ];
  }),
);

const READINGS: ReadonlyMap<string, Readings> = new Map([
  ...Object.entries(OF_BODY),
  ...OF_TASK,
]);

oracleProperty({
  id: 'expression-repeats',
  law: {
    statement:
      'An expression reads the same from the same values each time, whatever it was read with before, and as one that was compiled just now. One that failed before is no exception.',
    authority:
      'The CEL language definition (github.com/google/cel-spec, langdef.md): an expression has no side effects. expression-engine.port.ts gives an expression to read many times.',
    limits:
      'Up to four readings in a row, one after the other. What is read is in expression-values, and for the body of a webhook written by hand here.',
  },
  owns: [
    'src/platform/expressions/cel-expression.engine.ts#CelExpressionEngine.compile',
    'src/platform/expressions/cel-variables.ts#sanitizedForCel',
  ],
  histories: [...READINGS.keys()].flatMap((source) =>
    sequences(NAMED, 4)
      .filter((each) => each.length > 0)
      .map((reads) => ({ source, reads })),
  ),
  label: ({ source, reads }) => `${source}: ${reads.join(', ')}`,
  model: ({ source, reads }) =>
    reads.map((each) => READINGS.get(source)?.[each]),
  driver: noting(({ source, reads }, observe) => {
    const expression = engine.compile(source);
    const again = reads.map((each) => readBy(expression, variables(each)));

    observe('again', again.map(told));
    observe('in full', again);
    observe(
      'anew',
      reads.map((each) => readBy(engine.compile(source), variables(each))),
    );
  }),
  check: (_history, observations, expected): Verdict =>
    differs('error', 'no errors', seen(observations, 'error'), null) ??
    differs(
      'again',
      'the same values read the same',
      seen(observations, 'again'),
      expected,
    ) ??
    differs(
      'anew',
      'one compiled just now reads the same',
      seen(observations, 'anew'),
      seen(observations, 'in full'),
    ) ??
    pass,
  calibrations: [
    {
      name: 'it reads nothing',
      law: 'the same values read the same',
      history: { enumerated: 0 },
      corrupt: saying('again', [{ value: null }]),
    },
    {
      name: 'a new one reads nothing',
      law: 'one compiled just now reads the same',
      history: { enumerated: 0 },
      corrupt: saying('anew', [{ value: null }]),
    },
  ],
});
