// Which operators a check allows on which types.
//
//   task.line + issue.title    // two texts → a string
//   task.line + task.points    // a text and a number → does not check
import { CelExpressionEngine } from '@platform/expressions/cel-expression.engine';
import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles';

import { readBy, SCOPE } from './expression-readings';
import { NAMED, VALUES, variablesOf } from './expression-terms';
import { noting, saying, seen } from './histories';

const engine = new CelExpressionEngine();

const TYPED = {
  'task.line': 'string',
  'issue.title': 'string',
  'task.points': 'int',
  'issue.size': 'int',
  'task.weight': 'double',
  '1.5': 'double',
  'task.done': 'bool',
  true: 'bool',
  'task.names': 'list<string>',
  'task.sizes': 'list<int>',
  'task.marks': 'map<string, string>',
} as const;

type Source = keyof typeof TYPED;
type Type = (typeof TYPED)[Source];

const SOURCES: readonly Source[] = [
  'task.line',
  'issue.title',
  'task.points',
  'issue.size',
  'task.weight',
  '1.5',
  'task.done',
  'true',
  'task.names',
  'task.sizes',
  'task.marks',
];

const NUMBERS: readonly Type[] = ['int', 'double'];
const ORDERED: readonly Type[] = [...NUMBERS, 'string', 'bool'];
const LISTS: readonly Type[] = ['list<string>', 'list<int>'];
const MAP: Type = 'map<string, string>';
// A macro goes over the items of a list, or the keys of a map.
const MANY: readonly Type[] = [...LISTS, MAP];

type Typed = (one: Type, other: Type) => string | null;

const where = (allowed: boolean, type: string): string | null =>
  allowed ? type : null;

const arithmetic =
  (on: readonly Type[]): Typed =>
  (one, other) =>
    where(one === other && on.includes(one), one);

const equal: Typed = (one, other) => where(one === other, 'bool');

// The numbers of two types have one order.
const ordered: Typed = (one, other) =>
  where(
    (one === other && ORDERED.includes(one)) ||
      (NUMBERS.includes(one) && NUMBERS.includes(other)),
    'bool',
  );

const logical: Typed = (one, other) =>
  where(one === 'bool' && other === 'bool', 'bool');

const texts: Typed = (one, other) =>
  where(one === 'string' && other === 'string', 'bool');

const OPERATORS: Readonly<Record<string, Typed>> = {
  '(ONE + OTHER)': arithmetic([...NUMBERS, 'string', ...LISTS]),
  '(ONE - OTHER)': arithmetic(NUMBERS),
  '(ONE * OTHER)': arithmetic(NUMBERS),
  '(ONE / OTHER)': arithmetic(NUMBERS),
  '(ONE % OTHER)': arithmetic(['int']),
  '(ONE == OTHER)': equal,
  '(ONE != OTHER)': equal,
  '(ONE < OTHER)': ordered,
  '(ONE >= OTHER)': ordered,
  '(ONE && OTHER)': logical,
  '(ONE || OTHER)': logical,
  '(ONE in OTHER)': (one, other) =>
    where(
      other === `list<${one}>` ||
        (one === 'string' && other === 'map<string, string>'),
      'bool',
    ),
  'ONE.startsWith(OTHER)': texts,
  'ONE.contains(OTHER)': texts,
  '(task.done ? ONE : OTHER)': (one, other) => where(one === other, one),
  '(ONE ? OTHER : OTHER)': (one, other) => where(one === 'bool', other),
  'ONE.filter(each, OTHER)': (one, other) =>
    where(
      MANY.includes(one) && other === 'bool',
      one === MAP ? 'list<string>' : one,
    ),
  'ONE.exists(each, OTHER)': (one, other) =>
    where(MANY.includes(one) && other === 'bool', 'bool'),
  'ONE.map(each, OTHER)': (one, other) =>
    where(MANY.includes(one), `list<${other}>`),
  // With one side alone.
  '!ONE': (one) => where(one === 'bool', 'bool'),
  '-(ONE)': (one) => where(NUMBERS.includes(one), one),
  'size(ONE)': (one) =>
    where(
      one === 'string' || LISTS.includes(one) || one === 'map<string, string>',
      'int',
    ),
  'htmlUnescape(ONE)': (one) => where(one === 'string', 'string'),
  'ONE[0]': (one) =>
    one === 'list<string>' ? 'string' : one === 'list<int>' ? 'int' : null,
  'ONE.nothing': (one) => where(one === 'map<string, string>', 'string'),
  // A name that is not there at all.
  mONE: () => null,
};

interface History {
  readonly operator: string;
  readonly one: Source;
  readonly other: Source;
}

const sourceOf = ({ operator, one, other }: History): string =>
  operator.replaceAll('OTHER', other).replaceAll('ONE', one);

// An empty list or map is of any type of its kind.
const isOf = (value: unknown, type: string): boolean => {
  switch (type) {
    case 'string':
      return typeof value === 'string';
    case 'int':
      return typeof value === 'bigint';
    case 'double':
      return typeof value === 'number';
    case 'bool':
      return typeof value === 'boolean';
    case 'map<string, string>':
      return (
        typeof value === 'object' &&
        value !== null &&
        Object.values(value).every((each) => isOf(each, 'string'))
      );
    default:
      return (
        Array.isArray(value) &&
        value.every((each) => isOf(each, type.slice('list<'.length, -1)))
      );
  }
};

oracleProperty({
  id: 'expression-types',
  law: {
    statement:
      'An operator checks on the types that the CEL language has it for, and names the type it gives. It does not check on any other, nor does a name or a field that is not declared. What checks never fails on a type, and reads as a value of the type named.',
    authority:
      "The CEL language definition (github.com/google/cel-spec, langdef.md, the list of standard definitions). expression.spec.ts: 'rejects one that could never evaluate' and 'names the type a sound one evaluates to'.",
    limits:
      'One operator at a time, on names that are declared with a type. A key of a map that is not a string is not covered: the library checks it, and it then finds nothing. What each reads as is in expression-values.',
  },
  owns: [
    'src/platform/expressions/cel-expression.engine.ts#CelExpressionEngine.check',
    'src/platform/expressions/cel-expression.engine.ts#CelExpressionEngine.environmentOf',
  ],
  histories: Object.keys(OPERATORS)
    .flatMap((operator) =>
      SOURCES.flatMap((one) =>
        (operator.includes('OTHER') ? SOURCES : SOURCES.slice(0, 1)).map(
          (other): History => ({ operator, one, other }),
        ),
      ),
    )
    .filter(({ operator, one }) => operator !== 'ONE[0]' || TYPED[one] !== MAP),
  label: sourceOf,
  model: ({ operator, one, other }) =>
    OPERATORS[operator](TYPED[one], TYPED[other]),
  driver: noting((history, observe) => {
    const source = sourceOf(history);
    const check = engine.check(source, SCOPE);

    observe('type', check.valid ? check.type : null);
    observe(
      'misread',
      check.valid
        ? NAMED.map((named) =>
            readBy(engine.compile(source), variablesOf(VALUES[named])),
          ).filter(
            (reading) =>
              reading !== 'fails on a value' &&
              !('value' in reading && isOf(reading.value, check.type)),
          )
        : [],
    );
  }),
  check: (_history, observations, expected): Verdict =>
    differs('error', 'no errors', seen(observations, 'error'), null) ??
    differs(
      'type',
      'it checks on the types it is for',
      seen(observations, 'type'),
      expected,
    ) ??
    differs(
      'misread',
      'what checks reads as its type',
      seen(observations, 'misread'),
      [],
    ) ??
    pass,
  calibrations: [
    {
      name: 'two texts make a number',
      law: 'it checks on the types it is for',
      history: { enumerated: 0 },
      corrupt: saying('type', 'int'),
    },
    {
      name: 'it fails on a type',
      law: 'what checks reads as its type',
      history: { enumerated: 0 },
      corrupt: saying('misread', [{ failsWith: 'no_such_overload' }]),
    },
  ],
});
