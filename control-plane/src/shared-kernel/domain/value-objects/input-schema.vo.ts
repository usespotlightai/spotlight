import { startOf } from '@shared-kernel/domain/cut';
import { InvalidInputSchemaError } from '@shared-kernel/domain/exceptions/invalid-input-schema.error';
import {
  isJsonArray,
  isJsonObject,
  isJsonValue,
  type JsonObject,
  type JsonValue,
  owns,
  sameJson,
} from '@shared-kernel/domain/json-value';
import { nonEmpty } from '@shared-kernel/domain/non-empty';
import { FieldPath } from '@shared-kernel/domain/value-objects/field-path.vo';

const INPUT_TYPES = [
  'string',
  'number',
  'integer',
  'boolean',
  'object',
  'array',
  'null',
] as const;

export type InputType = (typeof INPUT_TYPES)[number];

export type ScalarInputType = 'string' | 'number' | 'integer' | 'boolean';

const DEEPEST = 8;

const DECIMAL = /^-?(\d+(\.\d*)?|\.\d+)([eE][+-]?\d+)?$/;

const MAX_SHOWN = 80;

const TYPE_WORDS: Readonly<Record<InputType, string>> = {
  string: 'text',
  number: 'a number',
  integer: 'a whole number',
  boolean: 'true or false',
  object: 'an object',
  array: 'a list',
  null: 'null',
};

export interface InputProblem {
  readonly at: FieldPath;
  readonly why: string;
}

type Raw = Readonly<Record<string, unknown>>;

const isRaw = (value: unknown): value is Raw =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const isInputType = (value: unknown): value is InputType =>
  (INPUT_TYPES as readonly unknown[]).includes(value);

const listOf = (value: unknown): readonly unknown[] =>
  Array.isArray(value) ? value : [];

const textOf = (value: unknown): string | null =>
  typeof value === 'string' && value.trim() !== '' ? value.trim() : null;

const numberOf = (value: unknown): number | null =>
  typeof value === 'number' && Number.isFinite(value) ? value : null;

const countOf = (value: unknown): number | null =>
  typeof value === 'number' && Number.isInteger(value) && value >= 0
    ? value
    : null;

// Far deeper than schemas that build on each other go. Leaving the rest out would hide what a tool takes, so a deeper one is refused.
const DEEPEST_ALL_OF = 64;

const flattened = (raw: Raw, seen: ReadonlySet<object>): Raw => {
  const collected = new Set(seen);
  const isNew = (each: unknown): each is Raw =>
    isRaw(each) && !collected.has(each);

  if (!listOf(raw.allOf).some(isNew)) {
    return raw;
  }

  const merged = new Map<string, unknown>();
  const properties = new Map<string, unknown>();
  const required: unknown[] = [];

  const collect = (part: Raw, level: number): void => {
    if (level > DEEPEST_ALL_OF) {
      throw new InvalidInputSchemaError(
        `nests allOf more than ${DEEPEST_ALL_OF} levels deep`,
      );
    }

    for (const [field, value] of Object.entries(part)) {
      if (field !== 'allOf' && !merged.has(field)) {
        merged.set(field, value);
      }
    }

    if (isRaw(part.properties)) {
      for (const [field, value] of Object.entries(part.properties)) {
        if (!properties.has(field)) {
          properties.set(field, value);
        }
      }
    }

    for (const each of listOf(part.required)) {
      required.push(each);
    }

    for (const member of listOf(part.allOf)) {
      if (isNew(member)) {
        collected.add(member);
        collect(member, level + 1);
      }
    }
  };

  collect(raw, 0);

  return {
    ...Object.fromEntries(merged),
    properties: Object.fromEntries(properties),
    required,
  };
};

const normalised = (
  value: unknown,
  depth: number,
  seen: ReadonlySet<object>,
): JsonObject => {
  if (!isRaw(value) || depth >= DEEPEST || seen.has(value)) {
    return {};
  }

  const within = new Set([...seen, value]);
  const raw = flattened(value, within);
  const deeper = (each: unknown) => normalised(each, depth + 1, within);
  const written: Record<string, JsonValue> = {};

  const types = [
    ...new Set(
      (Array.isArray(raw.type) ? raw.type : [raw.type]).filter(isInputType),
    ),
  ];
  if (types.length === 1) {
    written.type = types[0];
  } else if (types.length > 1) {
    written.type = types;
  }

  const listed = listOf(raw.enum).filter(isJsonValue);
  if (listed.length > 0) {
    written.enum = listed;
  }

  if ('const' in raw && isJsonValue(raw.const)) {
    written.const = raw.const;
  }

  if (isRaw(raw.properties)) {
    written.properties = Object.fromEntries(
      Object.entries(raw.properties).map(([field, each]) => [
        field,
        deeper(each),
      ]),
    );
  }

  const required = [
    ...new Set(
      listOf(raw.required).filter(
        (each): each is string => typeof each === 'string',
      ),
    ),
  ];
  if (required.length > 0) {
    written.required = required;
  }

  if (typeof raw.additionalProperties === 'boolean') {
    written.additionalProperties = raw.additionalProperties;
  }

  if (isRaw(raw.items)) {
    written.items = deeper(raw.items);
  }

  for (const choice of ['anyOf', 'oneOf'] as const) {
    const choices = listOf(raw[choice]).filter(isRaw).map(deeper);
    if (choices.length > 0) {
      written[choice] = choices;
    }
  }

  const description = textOf(raw.description);
  if (nonEmpty(description)) {
    written.description = description;
  }

  if ('default' in raw && isJsonValue(raw.default)) {
    written.default = raw.default;
  }

  const examples = Array.isArray(raw.examples)
    ? raw.examples.filter(isJsonValue)
    : 'example' in raw && isJsonValue(raw.example)
      ? [raw.example]
      : [];
  if (examples.length > 0) {
    written.examples = examples;
  }

  for (const bound of ['minimum', 'maximum'] as const) {
    const read = numberOf(raw[bound]);
    if (read !== null) {
      written[bound] = read;
    }
  }

  for (const bound of ['minLength', 'maxLength'] as const) {
    const read = countOf(raw[bound]);
    if (read !== null) {
      written[bound] = read;
    }
  }

  for (const key of ['pattern', 'format'] as const) {
    const read = textOf(raw[key]);
    if (nonEmpty(read)) {
      written[key] = read;
    }
  }

  return written;
};

const typesOf = (node: JsonObject): readonly InputType[] =>
  Array.isArray(node.type)
    ? node.type.filter(isInputType)
    : isInputType(node.type)
      ? [node.type]
      : [];

const kindOf = (node: JsonObject): InputType | null => {
  const types = typesOf(node);

  if (types.length > 0) {
    return types.find((each) => each !== 'null') ?? 'null';
  }

  const listed = Array.isArray(node.enum)
    ? node.enum
    : 'const' in node
      ? [node.const]
      : [];
  const kinds = new Set(
    listed.map((each) =>
      typeof each === 'string'
        ? 'string'
        : typeof each === 'number'
          ? 'number'
          : typeof each === 'boolean'
            ? 'boolean'
            : null,
    ),
  );
  const [only] = [...kinds];

  return kinds.size === 1 && only ? only : null;
};

const isOfType = (type: InputType, value: JsonValue): boolean => {
  switch (type) {
    case 'string':
      return typeof value === 'string';
    case 'number':
      return typeof value === 'number';
    case 'integer':
      return typeof value === 'number' && Number.isInteger(value);
    case 'boolean':
      return typeof value === 'boolean';
    case 'object':
      return isJsonObject(value);
    case 'array':
      return Array.isArray(value);
    case 'null':
      return value === null;
  }
};

const shown = (value: JsonValue): string => {
  const written = JSON.stringify(value);

  return written.length > MAX_SHOWN
    ? `${startOf(written, MAX_SHOWN - 1)}…`
    : written;
};

const lengthOf = (text: string): number => Array.from(text).length;

const problemIn = (
  node: JsonObject,
  value: JsonValue,
  at: FieldPath,
): InputProblem | null => {
  const invalid = (why: string): InputProblem => ({ at, why });

  if ('const' in node && !sameJson(node.const, value)) {
    return invalid(`is not ${shown(node.const)}`);
  }

  if (
    isJsonArray(node.enum) &&
    !node.enum.some((each) => sameJson(each, value))
  ) {
    return invalid(`is not one of ${node.enum.map(shown).join(', ')}`);
  }

  const types = typesOf(node);

  if (types.length > 0 && !types.some((each) => isOfType(each, value))) {
    return invalid(
      `is not ${types.map((each) => TYPE_WORDS[each]).join(' or ')}`,
    );
  }

  if (typeof value === 'string') {
    const length = lengthOf(value);

    if (typeof node.minLength === 'number' && length < node.minLength) {
      return invalid(`is shorter than ${node.minLength} characters`);
    }

    if (typeof node.maxLength === 'number' && length > node.maxLength) {
      return invalid(`is longer than ${node.maxLength} characters`);
    }
  }

  if (typeof value === 'number') {
    if (typeof node.minimum === 'number' && value < node.minimum) {
      return invalid(`is less than ${node.minimum}`);
    }

    if (typeof node.maximum === 'number' && value > node.maximum) {
      return invalid(`is more than ${node.maximum}`);
    }
  }

  if (isJsonArray(value) && isJsonObject(node.items)) {
    const items = node.items;

    for (const [index, each] of value.entries()) {
      const found = problemIn(items, each, at.to(index));
      if (found) {
        return found;
      }
    }
  }

  if (isJsonObject(value)) {
    const properties = isJsonObject(node.properties) ? node.properties : {};
    const required = isJsonArray(node.required) ? node.required : [];
    const missing = required.find(
      (field) => typeof field === 'string' && !owns(value, field),
    );

    if (typeof missing === 'string') {
      return invalid(`needs ${missing}`);
    }

    for (const [field, each] of Object.entries(value)) {
      const shape = properties[field];

      if (isJsonObject(shape)) {
        const found = problemIn(shape, each, at.to(field));
        if (found) {
          return found;
        }
      } else if (node.additionalProperties === false) {
        return invalid(`takes no ${field}`);
      }
    }
  }

  for (const choice of ['anyOf', 'oneOf'] as const) {
    const choices = node[choice];

    if (
      Array.isArray(choices) &&
      !choices.some(
        (each) => isJsonObject(each) && problemIn(each, value, at) === null,
      )
    ) {
      return invalid('is none of the shapes it may take');
    }
  }

  return null;
};

const parsedJson = (text: string): JsonValue | undefined => {
  try {
    const parsed: unknown = JSON.parse(text);

    return isJsonValue(parsed) ? parsed : undefined;
  } catch {
    return undefined;
  }
};

export class InputSchema {
  private constructor(readonly written: JsonObject) {}

  static of(raw: unknown): InputSchema {
    return new InputSchema(normalised(raw, 0, new Set()));
  }

  static ofType(
    type: ScalarInputType,
    description: string | null = null,
  ): InputSchema {
    return InputSchema.of(
      nonEmpty(description) ? { type, description } : { type },
    );
  }

  get type(): InputType | null {
    return kindOf(this.written);
  }

  get takesText(): boolean {
    return this.type === 'string';
  }

  get description(): string | null {
    return typeof this.written.description === 'string'
      ? this.written.description
      : null;
  }

  coerce(value: unknown): unknown {
    const type = this.type;

    if (this.problemWith(value) === null) {
      return value;
    }

    if (typeof value !== 'string') {
      return type === 'string' &&
        (typeof value === 'number' || typeof value === 'boolean')
        ? String(value)
        : value;
    }

    const trimmed = value.trim();

    switch (type) {
      case 'number':
      case 'integer':
        return DECIMAL.test(trimmed) ? Number(trimmed) : value;
      case 'boolean':
        return trimmed === 'true' ? true : trimmed === 'false' ? false : value;
      case 'object':
        return parsedJson(trimmed) ?? value;
      case 'array':
        return this.listFrom(value, parsedJson(trimmed));
      case 'null':
        return trimmed === 'null' ? null : value;
      case 'string':
      case null: {
        const parsed =
          trimmed.startsWith('{') || trimmed.startsWith('[')
            ? parsedJson(trimmed)
            : undefined;

        return parsed !== undefined && this.problemWith(parsed) === null
          ? parsed
          : value;
      }
    }
  }

  // Text from a command line: a JSON list, that list with each item coerced (as [1] for a list of text), or one item.
  private listFrom(text: string, parsed: JsonValue | undefined): unknown {
    const items = isJsonObject(this.written.items)
      ? new InputSchema(this.written.items)
      : null;
    const candidates: unknown[] = [
      parsed,
      ...(isJsonArray(parsed) && items
        ? [parsed.map((each) => items.coerce(each))]
        : []),
      [items ? items.coerce(text) : text],
    ];

    return (
      candidates.find(
        (each) => each !== undefined && this.problemWith(each) === null,
      ) ??
      parsed ??
      text
    );
  }

  problemWith(value: unknown): InputProblem | null {
    if (!isJsonValue(value)) {
      return { at: FieldPath.root(), why: 'is not JSON' };
    }

    return problemIn(this.written, value, FieldPath.root());
  }

  equals(other: InputSchema): boolean {
    return sameJson(this.written, other.written);
  }
}
