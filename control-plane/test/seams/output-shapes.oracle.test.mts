// The shape that Spotlight reads from the answers of a tool, and which answers its JSON schema then takes.
//
//   { a: 1 }; { a: 'x', b: true }   // → takes { a: 'y' } and { a: 2, b: false }, and not { b: true } or { a: 1, c: 1 }
//   { usr_10293: 1 }                // → takes any names, with a number each
import { OutputShape } from '@integrations/domain/value-objects/output-shape.vo';
import {
  isJsonObject,
  type JsonObject,
  type JsonValue,
  owns,
} from '@shared-kernel/domain/json-value';
import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles';

import { noting, saying, seen, sequences } from './histories';

const deep = (levels: number, end: JsonValue): JsonValue =>
  levels === 0 ? end : { in: deep(levels - 1, end) };

const wide = (names: number): JsonObject =>
  Object.fromEntries(
    Array.from({ length: names }, (_, at) => [
      `field_${String.fromCharCode(97 + (at % 26), 97 + Math.floor(at / 26))}`,
      at,
    ]),
  );

// The inner objects have a, or a and b: whether new names inside of a list make a record depends on their order, which is not tried.
const ANSWERS: readonly JsonValue[] = [
  null,
  true,
  1,
  'x',
  [],
  [1],
  ['x', null],
  [[1], []],
  {},
  { a: 1 },
  { a: 'x', b: true },
  { a: null },
  { a: { a: 1 } },
  { a: { a: 'x', b: 1 }, b: 2 },
  { a: [{ a: 1 }, { a: 1, b: 'x' }] },
  { c: 1 },
  { c: 1, d: 2, a: 3 },
  { usr_10293: 1 },
  { 'alice@example.com': { a: 1 } },
];

// What only some of the histories have answered, or none.
const OTHERS: readonly JsonValue[] = [
  false,
  0.5,
  '',
  [2, 3],
  ['1'],
  [true],
  [[]],
  [['x']],
  { b: true },
  { a: 2, b: false },
  { a: 'y', b: 1 },
  { a: true },
  { a: 1, e: 1 },
  { a: {} },
  { a: { a: 1, b: 1 } },
  { a: { a: 1, c: 1 } },
  { a: { b: 1 } },
  { a: [] },
  { a: [{ b: 'x' }] },
  { a: [{ a: 2, b: 3 }] },
  { e: 1, f: 'x' },
  { e: 1 },
  { usr_5: 'x' },
  { 'bob@example.com': {} },
  { 'bob@example.com': { a: 1, b: 1 } },
  { constructor: 1 },
];

// The last one is a text.
const ofUsers = (many: number): JsonValue =>
  Object.fromEntries(
    Array.from({ length: many }, (_, at) => [
      `usr_${100 + at}`,
      at < many - 1 ? 1 : 'x',
    ]),
  );

// Limits that need larger answers, each tried alone and after a small one.
const LARGE: readonly (readonly JsonValue[])[] = [
  [wide(40)],
  [wide(41)],
  [wide(40), { ...wide(39), one_more: 1 }],
  [deep(4, 1)],
  [deep(5, 1)],
  [deep(6, 1)],
  [deep(5, [])],
  [Array.from({ length: 20 }, (_, at) => (at < 19 ? 1 : 'x'))],
  [Array.from({ length: 21 }, (_, at) => (at < 20 ? 1 : 'x'))],
  [Array.from({ length: 21 }, () => 1)],
  [ofUsers(20)],
  [ofUsers(21)],
  [[[[[[1]]]]]],
  [[[[[[[1]]]]]]],
  // Names at the limits of what counts as a name, and just past them.
  [{ ['n'.repeat(64)]: 1 }],
  [{ ['n'.repeat(65)]: 1 }],
  [{ at_12: 1 }],
  [{ at_123: 1 }],
  [{ x_abcdefa: 1 }],
  [{ x_abcdefab: 1 }],
].flatMap((each: readonly JsonValue[]) => [
  each,
  [{ a: 1 }, ...each],
  [...each, 1],
]);

// Up to four kinds in one place, and more.
const MANY_KINDS: readonly (readonly JsonValue[])[] = [
  [null, true, 1, 'x'],
  ['x', 1, true, null],
  [null, true, 1, [1]],
  [null, true, 1, 'x', [1]],
  [{ a: 1 }, null, true, 1, 'x'],
  [[null, true, 1, 'x']],
  [[null, true, 1, 'x', [1]]],
  [{ a: null }, { a: true }, { a: 1 }, { a: 'x' }],
  [{ a: null }, { a: true }, { a: 1 }, { a: 'x' }, { a: [1] }],
];

const LARGE_TRIED: readonly JsonValue[] = [
  wide(40),
  wide(41),
  wide(39),
  { ...wide(40), field_aa: 'x' },
  { any: 1 },
  { any: 'x' },
  { any: true },
  ofUsers(21),
  Array.from({ length: 21 }, (_, at) => (at < 20 ? 1 : 'x')),
  deep(4, 1),
  deep(4, 'x'),
  deep(5, 1),
  deep(5, 'x'),
  deep(5, {}),
  deep(6, 1),
  [1, 'x'],
  [true],
  [[[[[1]]]]],
  [[[[['x']]]]],
  [[[[[[1]]]]]],
  [[[[[['x']]]]]],
];

const TRIED: readonly JsonValue[] = [...ANSWERS, ...OTHERS, ...LARGE_TRIED];

const DEEPEST = 5;
const MOST_KINDS = 4;
const MOST_NAMES = 40;
const MOST_READ = 20;

const isList = (value: unknown): value is readonly JsonValue[] =>
  Array.isArray(value);

const kindOf = (value: JsonValue): string =>
  value === null ? 'null' : isList(value) ? 'list' : typeof value;

const isNamedByData = (name: string): boolean =>
  !/^[A-Za-z_$][\w$-]{0,63}$/.test(name) ||
  /\d{3}/.test(name) ||
  /[0-9a-f]{8}/i.test(name);

const isRead = (value: JsonValue, depth: number): boolean =>
  depth < DEEPEST || (kindOf(value) !== 'object' && kindOf(value) !== 'list');

// Whether the names of objects are data: too many, spelled like data, or mostly new ones after others.
const areNamedByData = (objects: readonly JsonObject[]): boolean => {
  const known = new Set<string>();

  for (const each of objects) {
    const names = Object.keys(each);
    const fresh = names.filter((name) => !known.has(name));

    if (known.size > 0 && names.length > 0 && fresh.length * 2 > names.length) {
      return true;
    }

    names.forEach((name) => known.add(name));
  }

  return known.size > MOST_NAMES || [...known].some(isNamedByData);
};

// By the meaning of a shape: a value has the shape of what was seen where it is of a kind that was seen, and each part of it has the shape of what was seen in that place.
const hasShapeOf = (
  known: readonly JsonValue[],
  value: JsonValue,
  depth = 0,
): boolean => {
  const kinds = new Set(known.map(kindOf));

  if (
    known.length === 0 ||
    kinds.size > MOST_KINDS ||
    !known.every((each) => isRead(each, depth))
  ) {
    return true;
  }

  if (!kinds.has(kindOf(value))) {
    return false;
  }

  if (isList(value)) {
    const items = known.flatMap((each) => (isList(each) ? each : []));

    if (known.some((each) => isList(each) && each.length > MOST_READ)) {
      return true;
    }

    return value.every((each) => hasShapeOf(items, each, depth + 1));
  }

  if (!isJsonObject(value)) {
    return true;
  }

  const objects = known.filter(isJsonObject);

  if (areNamedByData(objects)) {
    const values = objects.flatMap((each) => Object.values(each));

    if (
      objects.some(
        (each) =>
          Object.keys(each).length > MOST_READ && areNamedByData([each]),
      )
    ) {
      return true;
    }

    return Object.values(value).every((each) =>
      hasShapeOf(values, each, depth + 1),
    );
  }

  return (
    Object.entries(value).every(
      ([name, each]) =>
        objects.some((object) => owns(object, name)) &&
        hasShapeOf(
          objects.flatMap((object) =>
            owns(object, name) ? [object[name]] : [],
          ),
          each,
          depth + 1,
        ),
    ) &&
    objects.length > 0 &&
    Object.keys(objects[0]).every(
      (name) =>
        owns(value, name) || !objects.every((object) => owns(object, name)),
    )
  );
};

const TAKES: Readonly<Record<string, string>> = {
  null: 'null',
  boolean: 'boolean',
  number: 'number',
  string: 'string',
  list: 'array',
  object: 'object',
};

const KNOWN = new Set([
  'type',
  'items',
  'properties',
  'required',
  'additionalProperties',
  'anyOf',
]);

const objectAt = (raw: unknown): JsonObject => {
  if (!isJsonObject(raw)) {
    throw new Error(`${JSON.stringify(raw)} is no schema`);
  }

  return raw;
};

// JSON Schema 2020-12, as far as shapes use it. Any other word in a schema is an error.
const takes = (schema: JsonObject, value: JsonValue): boolean => {
  const unknown = Object.keys(schema).find((each) => !KNOWN.has(each));

  if (unknown !== undefined) {
    throw new Error(`${unknown} is not used in a shape`);
  }

  if (isList(schema.anyOf)) {
    return schema.anyOf.some((each) => takes(objectAt(each), value));
  }

  if ('type' in schema && TAKES[kindOf(value)] !== schema.type) {
    return false;
  }

  if (isList(value)) {
    return (
      !('items' in schema) ||
      value.every((each) => takes(objectAt(schema.items), each))
    );
  }

  if (!isJsonObject(value)) {
    return true;
  }

  const properties = objectAt('properties' in schema ? schema.properties : {});
  const required: readonly unknown[] = isList(schema.required)
    ? schema.required
    : [];

  return (
    required.every((name) => owns(value, String(name))) &&
    Object.entries(value).every(([name, each]) => {
      if (owns(properties, name)) {
        return takes(objectAt(properties[name]), each);
      }

      const others = schema.additionalProperties;

      return typeof others === 'object' && others !== null
        ? takes(objectAt(others), each)
        : others !== false;
    })
  );
};

const written = (value: JsonValue): string => {
  const text = JSON.stringify(value);

  return text.length > 60 ? `${text.slice(0, 50)}… (${text.length})` : text;
};

const NAMES_IN_DATA = ['usr_10293', 'alice@example.com'];

const shapeOf = (answers: readonly JsonValue[]): OutputShape => {
  const [first, ...later] = answers;

  return later.reduce(
    (shape: OutputShape, each) => shape.mergedWith(OutputShape.of(each)),
    OutputShape.of(first),
  );
};

oracleProperty({
  id: 'output-shapes',
  law: {
    statement:
      'The schema of a shape takes an answer exactly if each part of it is of a kind that was seen in that place: with no field that was not seen there, and with every field that all of them had. It takes every answer that it was read from. Where the names of an object are data, any name will do, and the schema holds none of them: names of more than 64 characters, with other characters than those of a name, or with three digits or eight hexadecimal ones in a row, more than 40 names, or a later answer in which more than half the names are new. Where nothing was seen, in a list with more than 20 items or an object with more than 20 names that are data, where more than four kinds were, or in an object or a list below the fifth level, it takes anything. A shape that is stored after each answer and read back says the same.',
    authority:
      "output-shape.vo.spec.ts: 'makes a field one answer leaves out optional when merged', 'answers one of the shapes it saw, up to four, then anything', 'reads an object keyed by data as a record, never keeping its keys', 'reads an object with more fields than it keeps as a record', 'stops reading at five levels deep' and 'reads an object as a record once a later answer brings mostly new keys'. JSON Schema 2020-12 for what a schema takes.",
    limits:
      'One to three of the answers in ANSWERS, in every order, larger ones that reach a limit, and up to five kinds in one place; each schema is asked about every value in TRIED. Left out: an answer with more than 400 parts (output-shape.vo.spec.ts); new names in objects inside of others that make a record of them.',
  },
  owns: [
    'src/contexts/integrations/domain/value-objects/output-shape.vo.ts#OutputShape.of',
    'src/contexts/integrations/domain/value-objects/output-shape.vo.ts#OutputShape.mergedWith',
    'src/contexts/integrations/domain/value-objects/output-shape.vo.ts#OutputShape.fromStored',
    'src/contexts/integrations/domain/value-objects/output-shape.vo.ts#OutputShape.toJson',
  ],
  histories: [
    ...sequences(ANSWERS, 3).filter((each) => each.length > 0),
    ...LARGE,
    ...MANY_KINDS,
  ],
  label: (answers) => JSON.stringify(answers),
  resolve: (answers: readonly JsonValue[]) => answers,
  model: (answers) =>
    TRIED.filter((each) => hasShapeOf(answers, each)).map(written),
  driver: noting((answers, observe) => {
    const { schema } = shapeOf(answers);
    const [first, ...later] = answers;
    const restored = (shape: OutputShape): OutputShape =>
      OutputShape.fromStored(JSON.parse(JSON.stringify(shape.toJson())));
    const stored = later.reduce(
      (shape: OutputShape, each) =>
        restored(shape.mergedWith(OutputShape.of(each))),
      restored(OutputShape.of(first)),
    );

    observe('takes', TRIED.filter((each) => takes(schema, each)).map(written));
    observe(
      'refused of its own',
      answers.filter((each) => !takes(schema, each)).map(written),
    );
    observe(
      'names kept',
      NAMES_IN_DATA.filter((each) =>
        JSON.stringify([schema, stored.toJson()]).includes(each),
      ),
    );
    observe(
      'reads back the same',
      JSON.stringify(stored.schema) === JSON.stringify(schema),
    );
  }),
  check: (_answers, observations, expected): Verdict =>
    differs('error', 'no errors', seen(observations, 'error'), null) ??
    differs(
      'refused of its own',
      'it takes every answer that it was read from',
      seen(observations, 'refused of its own'),
      [],
    ) ??
    differs(
      'takes',
      'it takes exactly what has the shape',
      seen(observations, 'takes'),
      expected,
    ) ??
    differs(
      'names kept',
      'it keeps no name that is data',
      seen(observations, 'names kept'),
      [],
    ) ??
    differs(
      'reads back the same',
      'it is read back as it was stored',
      seen(observations, 'reads back the same'),
      true,
    ) ??
    pass,
  calibrations: [
    {
      name: 'it fails',
      law: 'no errors',
      history: { enumerated: 0 },
      corrupt: saying('error', 'Error'),
    },
    {
      name: 'it takes nothing',
      law: 'it takes exactly what has the shape',
      history: { enumerated: 0 },
      corrupt: saying('takes', []),
    },
    {
      name: 'it keeps an address',
      law: 'it keeps no name that is data',
      history: { enumerated: 0 },
      corrupt: saying('names kept', ['alice@example.com']),
    },
  ],
});
