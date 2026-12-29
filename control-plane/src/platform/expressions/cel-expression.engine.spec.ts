import { CelExpressionEngine } from '@platform/expressions/cel-expression.engine';
import { describe, expect, it } from 'vitest';

const engine = new CelExpressionEngine();

describe('the CEL library under the engine', () => {
  it.fails('converts the items of a list joined to an empty list', () => {
    expect(engine.compile('int(([] + ["7"])[0]) + 1').evaluate({})).toBe(8n);
  });

  it.fails('refuses to convert an empty string to an int', () => {
    expect(() => engine.compile('int("")').evaluate({})).toThrow(
      'cannot convert to int',
    );
  });
});
