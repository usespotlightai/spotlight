import { isDeepStrictEqual } from 'node:util';

import { type ASTNode, serialize } from '@marcbachmann/cel-js';
import type {
  ConditionParts,
  Expression,
} from '@platform/expressions/expression-engine.port';
import { ExpressionError } from '@platform/expressions/expression.errors';
import { fieldOf } from '@platform/json/field-of';

interface Reading {
  readonly parse: (source: string) => ASTNode;
  readonly compile: (source: string) => Expression;
}

// What a node says, without where it is written.
const meaningOf = (value: unknown): unknown => {
  if (Array.isArray(value)) {
    return value.map(meaningOf);
  }

  const op = fieldOf(value, 'op');

  return typeof op === 'string'
    ? { op, args: meaningOf(fieldOf(value, 'args')) }
    : value;
};

// The library writes a part out again. Where that says something else than the part did, nothing is known of it.
const partOf = (node: ASTNode, reading: Reading): ConditionParts => {
  try {
    const expression = reading.compile(serialize(node));

    return isDeepStrictEqual(
      meaningOf(reading.parse(expression.source)),
      meaningOf(node),
    )
      ? { kind: 'one', expression }
      : { kind: 'unknown' };
  } catch (error) {
    if (error instanceof ExpressionError) {
      return { kind: 'unknown' };
    }

    throw error;
  }
};

/** Takes a condition apart at each && and || that is not inside something else. */
export const conditionPartsOf = (
  node: ASTNode,
  reading: Reading,
): ConditionParts =>
  node.op === '&&' || node.op === '||'
    ? {
        kind: node.op === '&&' ? 'all' : 'any',
        parts: node.args.map((each) => conditionPartsOf(each, reading)),
      }
    : partOf(node, reading);
