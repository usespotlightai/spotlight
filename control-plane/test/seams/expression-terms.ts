// The part of CEL that a person writes, built up from what an expression may read. Each term knows its own type and,
// from the CEL language definition and never from the engine, what it reads as.
//
//   task.points / 0    // int, and cannot be read
//   task.done || 1 / 0 == 1    // bool, and true where the task is done
import type { SchemaFields } from '@platform/expressions/scope';

// A value stands in the way: a missing key, a division by zero, an integer too large.
class Unreadable extends Error {}

// Here the CEL library is known to differ from the language, so no law speaks of it.
class Unsettled extends Error {}

export interface Values {
  readonly line: string;
  readonly points: bigint;
  readonly weight: number;
  readonly done: boolean;
  readonly marks: Readonly<Record<string, string>>;
  readonly names: readonly string[];
  readonly sizes: readonly bigint[];
  readonly grades: readonly number[];
  readonly title: string;
  readonly size: bigint;
}

const LARGEST = 2n ** 63n - 1n;
const SMALLEST = -(2n ** 63n);

export const VALUES = {
  usual: {
    line: 'a',
    points: 2n,
    weight: 1.5,
    done: true,
    marks: { a: 'x', Done: '' },
    names: ['a', 'b'],
    sizes: [1n, 2n],
    grades: [1.5, 3],
    title: 'Done',
    size: -3n,
  },
  empty: {
    line: '',
    points: 0n,
    weight: 0,
    done: false,
    marks: {},
    names: [],
    sizes: [],
    grades: [],
    title: '',
    size: 0n,
  },
  extreme: {
    line: '&lt;é😀',
    points: LARGEST,
    weight: Infinity,
    done: true,
    marks: { '': '7', 'linear.issue': 'ENG-42' },
    names: ['', '7', 'a', 'a'],
    sizes: [SMALLEST, 0n, 1n],
    grades: [NaN, -2.5],
    title: '&amp;gt;',
    size: SMALLEST,
  },
} as const satisfies Record<string, Values>;

export type Named = keyof typeof VALUES;

export const NAMED: readonly Named[] = ['usual', 'empty', 'extreme'];

// What the engine is given for them.
export const variablesOf = (values: Values): Record<string, unknown> => {
  const { title, size, ...task } = values;

  return { task, issue: { title, size } };
};

export const TASK: SchemaFields = {
  line: 'string',
  points: 'int',
  weight: 'double',
  done: 'bool',
  marks: 'map<string, string>',
  names: 'list<string>',
  sizes: 'list<int>',
  grades: 'list<double>',
};

export const ISSUE: SchemaFields = { title: 'string', size: 'int' };

// What a term reads from: the values, and the item that a macro is at.
interface At {
  readonly values: Values;
  readonly text: string;
  readonly whole: bigint;
  readonly real: number;
}

export interface Term<T = unknown> {
  readonly source: string;
  readonly type: string;
  // The operator it was made with, to pick one of each.
  readonly made: string;
  readonly read: (at: At) => T;
}

type Marks = Readonly<Record<string, string>>;

interface Terms {
  readonly string: readonly Term<string>[];
  readonly int: readonly Term<bigint>[];
  readonly double: readonly Term<number>[];
  readonly bool: readonly Term<boolean>[];
  readonly strings: readonly Term<readonly string[]>[];
  readonly ints: readonly Term<readonly bigint[]>[];
  readonly doubles: readonly Term<readonly number[]>[];
  readonly marks: readonly Term<Marks>[];
}

const term = <T>(
  type: string,
  source: string,
  read: (at: At) => T,
  made = 'leaf',
): Term<T> => ({ type, source, read, made });

const whole = (value: bigint): bigint => {
  if (value > LARGEST || value < SMALLEST) {
    throw new Unreadable('too large');
  }

  return value;
};

// The library lets these leave the 64 bits of an int.
const settled = (value: bigint): bigint => {
  if (value > LARGEST || value < SMALLEST) {
    throw new Unsettled('an int past 64 bits');
  }

  return value;
};

const divisor = (value: bigint): bigint => {
  if (value === 0n) {
    throw new Unreadable('by zero');
  }

  return value;
};

const same = (one: unknown, other: unknown): boolean => {
  if (!Array.isArray(one) || !Array.isArray(other)) {
    return one === other;
  }

  // The library takes a list to equal itself, though NaN equals nothing.
  if (one === other && one.some((each) => Number.isNaN(each))) {
    throw new Unsettled('a list with NaN beside itself');
  }

  return (
    one.length === other.length &&
    one.every((each, index) => same(each, other[index]))
  );
};

const writtenDouble = (value: number): string =>
  value === Infinity ? '+Inf' : value === -Infinity ? '-Inf' : String(value);

const unescaped = (text: string): string =>
  text
    .split('&')
    .map((part, index) => {
      if (index === 0) {
        return part;
      }

      for (const [name, sign] of [
        ['amp;', '&'],
        ['lt;', '<'],
        ['gt;', '>'],
      ]) {
        if (part.startsWith(name)) {
          return sign + part.slice(name.length);
        }
      }

      return `&${part}`;
    })
    .join('');

const parsedInt = (text: string): bigint => {
  if (text === '') {
    throw new Unsettled('an empty text as an int');
  }

  if (!/^-?\d+$/.test(text)) {
    throw new Unreadable('not an int');
  }

  return whole(BigInt(text));
};

const truncated = (value: number): bigint => {
  if (!Number.isFinite(value)) {
    throw new Unreadable('not an int');
  }

  return settled(BigInt(Math.trunc(value)));
};

// A side that cannot be read does not matter where the other side decides alone.
const decided = (
  sides: readonly (() => boolean)[],
  deciding: boolean,
): boolean => {
  let unreadable: Unreadable | null = null;

  for (const side of sides) {
    try {
      if (side() === deciding) {
        return deciding;
      }
    } catch (error) {
      if (!(error instanceof Unreadable)) {
        throw error;
      }

      unreadable = error;
    }
  }

  if (unreadable !== null) {
    throw unreadable;
  }

  return !deciding;
};

const itemAt = <T>(list: readonly T[], index: bigint): T => {
  if (index < 0n || index >= BigInt(list.length)) {
    throw new Unreadable('no such item');
  }

  return list[Number(index)];
};

const markAt = (marks: Marks, key: string): string => {
  if (!Object.keys(marks).includes(key)) {
    throw new Unreadable('no such key');
  }

  return marks[key];
};

export const LEAVES: Terms = {
  string: [
    term('string', 'task.line', ({ values }) => values.line),
    term('string', 'issue.title', ({ values }) => values.title),
    term('string', '"a"', () => 'a'),
  ],
  int: [
    term('int', 'task.points', ({ values }) => values.points),
    term('int', 'issue.size', ({ values }) => values.size),
    term('int', '0', () => 0n),
    term('int', '2', () => 2n),
  ],
  double: [
    term('double', 'task.weight', ({ values }) => values.weight),
    term('double', '1.5', () => 1.5),
    term('double', '0.0', () => 0),
  ],
  bool: [
    term('bool', 'task.done', ({ values }) => values.done),
    term('bool', 'false', () => false),
  ],
  strings: [
    term('list<string>', 'task.names', ({ values }) => values.names),
    term('list<string>', '["a", "7"]', () => ['a', '7']),
  ],
  ints: [
    term('list<int>', 'task.sizes', ({ values }) => values.sizes),
    term('list<int>', '[2, 0]', () => [2n, 0n]),
  ],
  doubles: [
    term('list<double>', 'task.grades', ({ values }) => values.grades),
    term('list<double>', '[1.5]', () => [1.5]),
  ],
  marks: [
    term('map<string, string>', 'task.marks', ({ values }) => values.marks),
    term('map<string, string>', '{"a": "7"}', () => ({ a: '7' })),
  ],
};

const FIELDS = [
  'task.line',
  'task.points',
  'task.marks',
  'issue.title',
] as const;

type Pair<T> = readonly [Term<T>, Term<T>];

const pairs = <T>(
  ones: readonly Term<T>[],
  others: readonly Term<T>[],
): Pair<T>[] =>
  ones.flatMap((one) => others.map((other) => [one, other] as const));

const across = <A, B, R>(
  ones: readonly Term<A>[],
  others: readonly Term<B>[],
  made: (one: Term<A>, other: Term<B>) => Term<R>,
): Term<R>[] => ones.flatMap((one) => others.map((other) => made(one, other)));

const infix = <T, R>(
  of: readonly Pair<T>[],
  type: string,
  operators: Readonly<Record<string, (one: T, other: T) => R>>,
): Term<R>[] =>
  Object.entries(operators).flatMap(([operator, apply]) =>
    of.map(([one, other]) =>
      term(
        type,
        `(${one.source} ${operator} ${other.source})`,
        (at) => apply(one.read(at), other.read(at)),
        `${operator} of ${one.type}`,
      ),
    ),
  );

const equality = {
  '==': (one: unknown, other: unknown) => same(one, other),
  '!=': (one: unknown, other: unknown) => !same(one, other),
};

const order = <T extends string | bigint | number>() => ({
  '<': (one: T, other: T) => one < other,
  '<=': (one: T, other: T) => one <= other,
  '>': (one: T, other: T) => one > other,
  '>=': (one: T, other: T) => one >= other,
});

const chosen = <T>(
  when: readonly Term<boolean>[],
  of: readonly Pair<T>[],
): Term<T>[] =>
  when.flatMap((each) =>
    of
      .filter(([one, other]) => one.source !== other.source)
      .map(([one, other]) =>
        term(
          one.type,
          `(${each.source} ? ${one.source} : ${other.source})`,
          (at) => (each.read(at) ? one.read(at) : other.read(at)),
          'choice',
        ),
      ),
  );

const called = <A, R>(
  type: string,
  name: string,
  of: readonly Term<A>[],
  apply: (value: A) => R,
): Term<R>[] =>
  of.map((each) =>
    term(
      type,
      `${name}(${each.source})`,
      (at) => apply(each.read(at)),
      `${name} of ${each.type}`,
    ),
  );

const indexed = <T>(
  type: string,
  lists: readonly Term<readonly T[]>[],
  at: readonly Term<bigint>[],
): Term<T>[] =>
  across(lists, at, (list, index) =>
    term(
      type,
      `${list.source}[${index.source}]`,
      (from) => itemAt(list.read(from), index.read(from)),
      'item',
    ),
  );

const listed = <T>(
  type: string,
  of: readonly Pair<T>[],
): Term<readonly T[]>[] =>
  of.map(([one, other]) =>
    term(
      type,
      `[${one.source}, ${other.source}]`,
      (at) => [one.read(at), other.read(at)],
      'list',
    ),
  );

const TEXT = term('string', 'text', ({ text }) => text);
const WHOLE = term('int', 'whole', (at) => at.whole);
const REAL = term('double', 'real', ({ real }) => real);

const overItems = <T>(
  lists: readonly Term<readonly T[]>[],
  item: Term<T>,
  bound: (at: At, value: T) => At,
  tests: readonly Term<boolean>[],
): { asked: Term<boolean>[]; kept: Term<readonly T[]>[] } => ({
  asked: (
    [
      { name: 'exists', deciding: true },
      { name: 'all', deciding: false },
    ] as const
  ).flatMap(({ name, deciding }) =>
    across(lists, tests, (list, test) =>
      term(
        'bool',
        `${list.source}.${name}(${item.source}, ${test.source})`,
        (at) =>
          decided(
            list.read(at).map((value) => () => test.read(bound(at, value))),
            deciding,
          ),
        name,
      ),
    ),
  ),
  kept: across(lists, tests, (list, test) =>
    term(
      list.type,
      `${list.source}.filter(${item.source}, ${test.source})`,
      (at) => list.read(at).filter((value) => test.read(bound(at, value))),
      'filter',
    ),
  ),
});

const mapped = <A, B>(
  type: string,
  lists: readonly Term<readonly A[]>[],
  item: Term<A>,
  bound: (at: At, value: A) => At,
  into: readonly Term<B>[],
): Term<readonly B[]>[] =>
  across(lists, into, (list, each) =>
    term(
      type,
      `${list.source}.map(${item.source}, ${each.source})`,
      (at) => list.read(at).map((value) => each.read(bound(at, value))),
      'map',
    ),
  );

const withText = (at: At, text: string): At => ({ ...at, text });
const withWhole = (at: At, value: bigint): At => ({ ...at, whole: value });
const withReal = (at: At, real: number): At => ({ ...at, real });

// Every operator over every two of the terms.
export const over = (ones: Terms, others: Terms): Terms => {
  const string = pairs(ones.string, others.string);
  const int = pairs(ones.int, others.int);
  const double = pairs(ones.double, others.double);
  const bool = pairs(ones.bool, others.bool);
  const strings = pairs(ones.strings, others.strings);
  const ints = pairs(ones.ints, others.ints);
  const doubles = pairs(ones.doubles, others.doubles);
  const texts = overItems(ones.strings, TEXT, withText, [
    ...infix(pairs([TEXT], others.string), 'bool', equality),
    ...infix(
      pairs(called('int', 'int', [TEXT], parsedInt), others.int),
      'bool',
      {
        '>': (one, other) => one > other,
      },
    ),
  ]);
  const wholes = overItems(ones.ints, WHOLE, withWhole, [
    ...infix(pairs([WHOLE], others.int), 'bool', order<bigint>()),
    ...infix(
      pairs(
        infix(pairs(others.int, [WHOLE]), 'int', {
          '/': (one, by) => settled(one / divisor(by)),
        }),
        [LEAVES.int[3]],
      ),
      'bool',
      equality,
    ),
  ]);
  const reals = overItems(ones.doubles, REAL, withReal, [
    ...infix(pairs([REAL], others.double), 'bool', order<number>()),
  ]);

  return {
    string: [
      ...infix(string, 'string', { '+': (one, other) => one + other }),
      ...chosen(others.bool, string.slice(0, 4)),
      ...indexed('string', ones.strings, others.int),
      ...across(ones.marks, others.string, (marks, key) =>
        term(
          'string',
          `${marks.source}[${key.source}]`,
          (at) => markAt(marks.read(at), key.read(at)),
          'mark',
        ),
      ),
      ...called('string', 'string', ones.int, String),
      ...called('string', 'string', ones.double, writtenDouble),
      ...called('string', 'htmlUnescape', ones.string, unescaped),
    ],
    int: [
      ...infix(int, 'int', {
        '+': (one, other) => whole(one + other),
        '-': (one, other) => whole(one - other),
        '*': (one, other) => whole(one * other),
        '/': (one, other) => settled(one / divisor(other)),
        '%': (one, other) => one % divisor(other),
      }),
      ...ones.int.map((each) =>
        term('int', `-(${each.source})`, (at) => settled(-each.read(at)), '-'),
      ),
      ...chosen(others.bool, int.slice(0, 4)),
      ...indexed('int', ones.ints, others.int),
      ...called('int', 'size', ones.string, (text) =>
        BigInt(Array.from(text).length),
      ),
      ...called('int', 'size', ones.strings, (list) => BigInt(list.length)),
      ...called('int', 'size', ones.marks, (marks) =>
        BigInt(Object.keys(marks).length),
      ),
      ...called('int', 'int', ones.double, truncated),
      ...called('int', 'int', ones.string, parsedInt),
    ],
    double: [
      ...infix(double, 'double', {
        '+': (one, other) => one + other,
        '-': (one, other) => one - other,
        '*': (one, other) => one * other,
        '/': (one, other) => one / other,
      }),
      ...chosen(others.bool, double.slice(0, 4)),
      ...indexed('double', ones.doubles, others.int),
      ...called('double', 'double', ones.int, Number),
    ],
    bool: [
      ...infix(string, 'bool', { ...equality, ...order<string>() }),
      ...infix(int, 'bool', { ...equality, ...order<bigint>() }),
      ...infix(double, 'bool', { ...equality, ...order<number>() }),
      ...infix(bool, 'bool', equality),
      ...infix(strings, 'bool', equality),
      ...infix(doubles, 'bool', equality),
      ...(['&&', '||'] as const).flatMap((operator) =>
        bool.map(([one, other]) =>
          term(
            'bool',
            `(${one.source} ${operator} ${other.source})`,
            (at) =>
              decided(
                [() => one.read(at), () => other.read(at)],
                operator === '||',
              ),
            operator,
          ),
        ),
      ),
      ...ones.bool.map((each) =>
        term('bool', `!${each.source}`, (at) => !each.read(at), '!'),
      ),
      ...chosen(others.bool, bool.slice(0, 4)),
      ...(['startsWith', 'endsWith', 'contains'] as const).flatMap((name) =>
        string.map(([one, other]) =>
          term(
            'bool',
            `${one.source}.${name}(${other.source})`,
            (at) => {
              const text = one.read(at);
              const part = other.read(at);

              return name === 'startsWith'
                ? text.startsWith(part)
                : name === 'endsWith'
                  ? text.endsWith(part)
                  : text.includes(part);
            },
            name,
          ),
        ),
      ),
      ...within(ones.string, others.strings),
      ...within(ones.int, others.ints),
      ...within(ones.double, others.doubles),
      ...FIELDS.map((field) =>
        term('bool', `has(${field})`, () => true, 'has'),
      ),
      ...texts.asked,
      ...wholes.asked,
      ...reals.asked,
      // A macro in a macro reads the items of both.
      ...overItems(
        ones.strings,
        TEXT,
        withText,
        overItems(
          others.ints,
          WHOLE,
          withWhole,
          infix(
            pairs(
              called('int', 'size', [TEXT], (text) => BigInt(text.length)),
              [WHOLE],
            ),
            'bool',
            equality,
          ),
        ).asked,
      ).asked,
    ],
    strings: [
      ...infix(strings, 'list<string>', {
        '+': (one, other) => [...one, ...other],
      }),
      ...listed('list<string>', string),
      ...texts.kept,
      ...mapped(
        'list<string>',
        ones.strings,
        TEXT,
        withText,
        infix(pairs([TEXT], others.string), 'string', {
          '+': (one, other) => one + other,
        }),
      ),
    ],
    ints: [
      ...infix(ints, 'list<int>', { '+': (one, other) => [...one, ...other] }),
      ...listed('list<int>', int),
      ...wholes.kept,
      ...mapped(
        'list<int>',
        ones.ints,
        WHOLE,
        withWhole,
        infix(pairs(others.int, [WHOLE]), 'int', {
          '%': (one, other) => one % divisor(other),
        }),
      ),
    ],
    doubles: [
      ...infix(doubles, 'list<double>', {
        '+': (one, other) => [...one, ...other],
      }),
      ...listed('list<double>', double),
      ...reals.kept,
    ],
    marks: ones.string.map((each) =>
      term(
        'map<string, string>',
        `{"a": ${each.source}}`,
        (at) => ({ a: each.read(at) }),
        'marks',
      ),
    ),
  };
};

const within = <T>(
  items: readonly Term<T>[],
  lists: readonly Term<readonly T[]>[],
): Term<boolean>[] =>
  across(items, lists, (item, list) =>
    term(
      'bool',
      `(${item.source} in ${list.source})`,
      (at) => {
        const wanted = item.read(at);

        return list.read(at).some((each) => same(each, wanted));
      },
      'in',
    ),
  );

const oneOfEach = <T>(terms: readonly Term<T>[]): Term<T>[] => {
  const made = new Map<string, Term<T>>();

  for (const each of terms) {
    if (!made.has(each.made)) {
      made.set(each.made, each);
    }
  }

  return [...made.values()];
};

// One term of each operator, to build on.
export const samplesOf = (terms: Terms): Terms => ({
  string: oneOfEach(terms.string),
  int: oneOfEach(terms.int),
  double: oneOfEach(terms.double),
  bool: oneOfEach(terms.bool),
  strings: oneOfEach(terms.strings),
  ints: oneOfEach(terms.ints),
  doubles: oneOfEach(terms.doubles),
  marks: oneOfEach(terms.marks),
});

export const every = (terms: Terms): Term[] => [
  ...terms.string,
  ...terms.int,
  ...terms.double,
  ...terms.bool,
  ...terms.strings,
  ...terms.ints,
  ...terms.doubles,
  ...terms.marks,
];

export type Reading = { readonly value: unknown } | 'fails on a value';

// Null where the library is known to differ from the language.
export const readingOf = (each: Term, values: Values): Reading | null => {
  try {
    return { value: each.read({ values, text: '', whole: 0n, real: 0 }) };
  } catch (error) {
    if (error instanceof Unreadable) {
      return 'fails on a value';
    }

    if (error instanceof Unsettled) {
      return null;
    }

    throw error;
  }
};
