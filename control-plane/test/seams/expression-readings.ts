// What the engine makes of an expression, in the words of the oracles.
import type { CelVariables } from '@platform/expressions/cel-variables';
import type { Expression } from '@platform/expressions/expression-engine.port';
import { Scope } from '@platform/expressions/scope';
import { fieldOf } from '@platform/json/field-of';

import { ISSUE, type Reading, TASK } from './expression-terms';

export const SCOPE = Scope.of({
  task: { schema: TASK },
  issue: 'Issue',
  body: 'dyn',
}).typed([['Issue', ISSUE]]);

// What a value can do to an expression whose types are right.
const OF_VALUES: readonly unknown[] = [
  'no_such_key',
  'index_out_of_range',
  'index_out_of_bounds',
  'division_by_zero',
  'modulo_by_zero',
  'numeric_overflow',
  'int_conversion_error',
  'double_conversion_error',
];

export const readBy = (
  expression: Expression,
  variables: CelVariables,
): Reading | { readonly failsWith: string } => {
  try {
    return { value: expression.evaluate(variables) };
  } catch (error) {
    const code = fieldOf(error, 'code');

    return error instanceof Error &&
      error.name === 'EvaluationError' &&
      OF_VALUES.includes(code)
      ? 'fails on a value'
      : { failsWith: String(code ?? error) };
  }
};
