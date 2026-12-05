import { InvalidJudgeCriteriaError } from '@shared-kernel/domain/exceptions/invalid-judge-criteria.error';
import { JudgeCriteria } from '@shared-kernel/domain/value-objects/judge-criteria.vo';
import { describe, expect, it } from 'vitest';

describe('JudgeCriteria', () => {
  it('trims its claims and asks every claim to be met by default', () => {
    const criteria = JudgeCriteria.of({
      claims: [' It retries. ', 'It logs.'],
    });

    expect(criteria.claims).toEqual(['It retries.', 'It logs.']);
    expect(criteria.passThreshold).toBe(1);
  });

  it('keeps no claims when a station adds none to the reference question', () => {
    const criteria = JudgeCriteria.of({ claims: [] });

    expect(criteria.claims).toEqual([]);
    expect(criteria.passThreshold).toBe(1);
  });

  it('keeps a pass threshold set with claims', () => {
    expect(
      JudgeCriteria.of({ claims: ['A.', 'B.', 'C.'], passThreshold: 2 / 3 })
        .passThreshold,
    ).toBe(2 / 3);
  });

  it('keeps its must-hold claims, none by default, and tells judges apart by them (DOP-66)', () => {
    const plain = JudgeCriteria.of({ claims: ['A.', 'B.'] });
    const holding = JudgeCriteria.of({
      claims: ['A.', 'B.'],
      mustHold: ['B. '],
    });

    expect(plain.mustHold).toEqual([]);
    expect(holding.mustHold).toEqual(['B.']);
    expect(holding.equals(plain)).toBe(false);
  });

  it.each([
    [{ claims: ['  '] }],
    [{ claims: ['x'.repeat(501)] }],
    [{ claims: Array.from({ length: 21 }, () => 'A claim.') }],
    [{ claims: ['A claim.'], passThreshold: 1.2 }],
    [{ claims: ['A claim.'], passThreshold: 0 }],
    [{ claims: [], passThreshold: 0.5 }],
    [{ claims: ['A claim.'], mustHold: ['Another claim.'] }],
  ])('rejects a judge it cannot judge by', (input) => {
    expect(() => JudgeCriteria.of(input)).toThrow(InvalidJudgeCriteriaError);
    expect(JudgeCriteria.readable(input)).toBeNull();
  });
});
