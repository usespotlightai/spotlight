import { CelExpressionEngine } from '@platform/expressions/cel-expression.engine';
import type { ConditionParts } from '@platform/expressions/expression-engine.port';
import { describe, expect, it } from 'vitest';

const engine = new CelExpressionEngine();

const shown = (parts: ConditionParts): unknown => {
  switch (parts.kind) {
    case 'one':
      return parts.expression.source;
    case 'unknown':
      return null;
    case 'all':
    case 'any':
      return { [parts.kind]: parts.parts.map(shown) };
  }
};

const partsOf = (source: string): unknown => shown(engine.partsOf(source));

describe('the parts of a condition', () => {
  it('are taken apart at each && and ||', () => {
    expect(partsOf("(a == '' || b) && (c.d(e, e > 1 && f))")).toEqual({
      all: [{ any: ['a == ""', 'b'] }, 'c.d(e, e > 1 && f)'],
    });
  });

  it.each([
    ['!(a && b)', '!(a && b)'],
    ['a ? b && c : d', 'a ? b && c : d'],
    ["a == '&& b'", 'a == "&& b"'],
  ])('leave %s whole', (source, whole) => {
    expect(partsOf(source)).toBe(whole);
  });

  it('are evaluated like the condition itself', () => {
    const parts = engine.partsOf("(a + b) == 'xy' && c");

    expect(
      parts.kind === 'all' && parts.parts[0].kind === 'one'
        ? parts.parts[0].expression.evaluate({ a: 'x', b: 'y' })
        : null,
    ).toBe(true);
  });

  it('are unknown where they cannot be written out as they were', () => {
    // The library writes this number out with nine digits after the point.
    expect(partsOf('a == 0.12345678901 && b')).toEqual({ all: [null, 'b'] });
    // And it leaves out these brackets.
    expect(partsOf('a - (b - c) == 1')).toBeNull();
    // Each of these letters takes six characters once it is written out.
    expect(partsOf(`a == '${'ä'.repeat(500)}' && b`)).toEqual({
      all: [null, 'b'],
    });
  });
});
