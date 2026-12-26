import {
  ReservedNameError,
  TooLargeToReadError,
} from '@platform/expressions/expression.errors';
import { startOf } from '@shared-kernel/domain/cut';

const MAX_DEPTH = 24;

/** The most values that a value may have that an expression reads. */
export const MOST_VALUES = 20_000;

const MAX_ITEMS = 512;

const RESERVED = new Set(['__proto__', 'constructor', 'prototype']);

const SANITIZED = new WeakSet();

export type ReservedNames = 'dropped' | 'refused';

// Whoever parses a text within an expression is not told who asks. It is kept here only while everything between setting
// it and setting it back is synchronous: after an await, others would read what was set for this one.
let whileEvaluating: ReservedNames = 'dropped';

/** Does the work with the reserved names in whatever it sanitizes dropped or refused. */
export const withReservedNames = <T>(
  reserved: ReservedNames,
  work: () => T,
): T => {
  const before = whileEvaluating;
  whileEvaluating = reserved;

  try {
    return work();
  } finally {
    whileEvaluating = before;
  }
};

export type CelVariables = Readonly<Record<string, unknown>>;

const isPlainObject = (node: object): boolean => {
  const prototype: unknown = Object.getPrototypeOf(node);

  return prototype === Object.prototype || prototype === null;
};

const LONGEST_NAME = 60;

const written = (path: readonly string[]): string =>
  path
    .filter((each) => each !== '')
    .map((each) => startOf(each, LONGEST_NAME))
    .join('.');

const listNamed = (path: readonly string[]): string =>
  ['the list', written(path)].filter((each) => each !== '').join(' ');

const valueNamed = (path: readonly string[]): string =>
  written(path) || 'the value';

export const tooManyValues = (name: string): TooLargeToReadError =>
  new TooLargeToReadError(
    valueNamed([name]),
    `has more than ${MOST_VALUES} values, which is the most that can be read`,
  );

/**
 * CEL rejects reserved names only in expressions, so they are removed from the data also. What is too large is refused
 * and never cut, as an expression could not tell what was left out. For the same reason, whoever decides by the names
 * that are there has the reserved ones refused. `name` is what the value is called where it is refused.
 */
export const sanitizedForCel = (
  value: unknown,
  name = 'the payload',
): unknown => {
  const path = [name];
  let nodes = 0;

  const within = (step: string, node: unknown, depth: number): unknown => {
    path.push(step);
    const read = walk(node, depth);
    path.pop();

    return read;
  };

  const walk = (node: unknown, depth: number): unknown => {
    if (++nodes > MOST_VALUES) {
      throw tooManyValues(name);
    }

    if (depth > MAX_DEPTH) {
      throw new TooLargeToReadError(
        valueNamed(path.slice(0, 4)),
        `is nested deeper than ${MAX_DEPTH} levels, which is the most that can be read`,
      );
    }

    if (node === null || typeof node !== 'object') {
      return node;
    }

    if (Array.isArray(node)) {
      if (node.length > MAX_ITEMS) {
        throw new TooLargeToReadError(
          listNamed(path),
          `has ${node.length} items, and the most that can be read is ${MAX_ITEMS}`,
        );
      }

      return node.map((each, at) => within(String(at), each, depth + 1));
    }

    if (node instanceof Map) {
      return new Map(
        [...node.entries()].map(([key, each]: [unknown, unknown]) => [
          key,
          within(String(key), each, depth + 1),
        ]),
      );
    }

    if (!isPlainObject(node)) {
      return node;
    }

    const plain: Record<string, unknown> = {};
    Object.setPrototypeOf(plain, null);

    for (const [key, each] of Object.entries(node)) {
      if (!RESERVED.has(key)) {
        plain[key] = within(key, each, depth + 1);
      } else if (whileEvaluating === 'refused') {
        throw new ReservedNameError(valueNamed(path), key);
      }
    }

    return plain;
  };

  const sanitized = walk(value, 0);

  if (typeof sanitized === 'object' && sanitized !== null) {
    SANITIZED.add(sanitized);
  }

  return sanitized;
};

/** Whether nothing in the variables is nested deeper or has more parts than sanitizedForCel lets through. */
export const areSanitized = (variables: CelVariables): boolean =>
  Object.values(variables).every(
    (each) => typeof each !== 'object' || each === null || SANITIZED.has(each),
  );
