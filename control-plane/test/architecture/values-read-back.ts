import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

import { SOURCE_ROOT } from './source-index';
import { type Kept, OF_SEVERAL_PARTS } from './values-of-several-parts';

// What a value looks like, one of each shape the value objects ask for.
const SHAPES = [
  'a',
  'ab-1',
  'a/b',
  'a/b/c.ts',
  'a.b',
  'a@b.co',
  'Deploy it',
  'https://a.co/b',
  '12',
  '#a1b2c3',
  'a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4e5f6a1b2',
  '123e4567-e89b-42d3-a456-426614174000',
];

// What people and agents leave around a value, and what cleaning takes away again.
const EDGES = [' ', '.', '/', '\\', '.git', '\n', '\u00a0', '-', '_', '"', 'É'];

// What a text may hold unseen, and a character of two halves, whole and cut.
const UNSEEN = ['\u0000', '\ufeff', '\u2028', '🚀', '\ud83d', '\ude80'];

const PAIRS = [
  '',
  ...EDGES,
  ...UNSEEN,
  ...UNSEEN.flatMap((a) => ['.', ' ', '/'].flatMap((b) => [a + b, b + a])),
  ...EDGES.flatMap((a) => EDGES.map((b) => a + b)),
];

const INPUTS = [
  ...PAIRS,
  ...SHAPES.flatMap((shape) => [
    ...PAIRS.flatMap((edge) => [`${shape}${edge}`, `${edge}${shape}`]),
    ...EDGES.flatMap((edge) => [
      `${edge}${shape}${edge}`,
      `a/${edge}`,
      `a/${edge}.git`,
    ]),
    ...[50, 100, 200, 500, 1_000, 2_000].map(
      (length) => `${shape}${' é.'.repeat(length)}`,
    ),
  ]),
];

// Made of something else than the text they are read back from.
const NOT_MADE_OF_TEXT = new Set(['HealthSampleGroup', 'PrincipalRef']);

type Factory = (raw: string) => unknown;

const factoryOf = (holder: object, name: string): Factory | null => {
  const found: unknown = Reflect.get(holder, name);

  return typeof found === 'function' && found.length === 1
    ? (raw) => Reflect.apply(found, holder, [raw]) as unknown
    : null;
};

const textOf = (made: unknown): string | null => {
  if (typeof made !== 'object' || made === null) {
    return null;
  }
  const value: unknown = Reflect.get(made, 'value');

  return typeof value === 'string' ? value : null;
};

const attempt = (make: Factory, raw: string): string | null => {
  try {
    return textOf(make(raw));
  } catch {
    return null;
  }
};

const valueObjectFiles = (): readonly string[] =>
  readdirSync(SOURCE_ROOT, { recursive: true, encoding: 'utf8' })
    .filter((each) => /domain\/value-objects\/[^/]+\.vo\.ts$/.test(each))
    .sort();

// A text goes to the database as UTF-8, which has no half characters.
const stored = (text: string): string => Buffer.from(text).toString();

interface Verdict {
  readonly judged: boolean;
  readonly violation: string | null;
}

const ofSeveralParts = (name: string): Verdict | null => {
  const make = new Map(Object.entries(OF_SEVERAL_PARTS)).get(name);

  if (make === undefined) {
    return null;
  }

  let judged = false;

  for (const raw of INPUTS) {
    let made: Kept;
    try {
      made = make(raw);
    } catch {
      continue;
    }
    judged = true;

    let read: string;
    try {
      read = made.read();
    } catch (error) {
      read = String(error);
    }

    if (read !== made.kept) {
      return {
        judged,
        violation: `${name} made of ${JSON.stringify(raw)} keeps ${made.kept}, which reads back as ${read}`,
      };
    }
  }

  return { judged, violation: null };
};

const ofOneText = (name: string, holder: object): Verdict => {
  const reads = factoryOf(holder, 'rehydrate') ?? factoryOf(holder, 'of');
  let judged = false;

  if (reads === null) {
    return { judged, violation: null };
  }

  for (const made of ['of', 'from']) {
    const make = factoryOf(holder, made);

    for (const raw of make === null ? [] : INPUTS) {
      const value = make && attempt(make, raw);

      if (value === null) {
        continue;
      }
      judged = true;
      const read = attempt(reads, stored(value));

      if (read !== stored(value)) {
        return {
          judged,
          violation: `${name}.${made}(${JSON.stringify(raw)}) keeps ${JSON.stringify(value)}, which reads back as ${JSON.stringify(read)}`,
        };
      }
    }
  }

  return { judged, violation: null };
};

const classesIn = (exported: unknown): readonly (readonly [string, object])[] =>
  typeof exported === 'object' && exported !== null
    ? Object.keys(exported).flatMap((name) => {
        const holder: unknown = Reflect.get(exported, name);

        return typeof holder === 'function' ? [[name, holder] as const] : [];
      })
    : [];

/**
 * Value objects that keep something they refuse, or change, when it is read from the database.
 * `judged` names those that kept at least one text; `unjudged` those that are read back and kept none.
 */
export const valuesNotReadBack = async (): Promise<{
  readonly judged: readonly string[];
  readonly unjudged: readonly string[];
  readonly violations: readonly string[];
}> => {
  const judged: string[] = [];
  const unjudged: string[] = [];
  const violations: string[] = [];

  for (const file of valueObjectFiles()) {
    const exported: unknown = await import(
      pathToFileURL(join(SOURCE_ROOT, file)).href
    );

    for (const [name, holder] of classesIn(exported)) {
      const verdict = NOT_MADE_OF_TEXT.has(name)
        ? { judged: false, violation: null }
        : (ofSeveralParts(name) ?? ofOneText(name, holder));

      if (verdict.judged) {
        judged.push(name);
      } else if (typeof Reflect.get(holder, 'rehydrate') === 'function') {
        unjudged.push(name);
      }
      if (verdict.violation !== null) {
        violations.push(verdict.violation);
      }
    }
  }

  return { judged, unjudged: unjudged.sort(), violations };
};
