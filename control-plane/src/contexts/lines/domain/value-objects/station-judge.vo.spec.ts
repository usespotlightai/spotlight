import { InvalidStationJudgeError } from '@lines/domain/exceptions/invalid-station-judge.error';
import { StationJudge } from '@lines/domain/value-objects/station-judge.vo';
import { describe, expect, it } from 'vitest';

const JUDGE = {
  claims: ['It adds a test.', ' It touches one file. '],
};

const errorOf = (over: Record<string, unknown>) => {
  try {
    StationJudge.of({ ...JUDGE, ...over });
  } catch (error) {
    return error;
  }

  throw new Error('it was accepted');
};

describe('StationJudge', () => {
  it('keeps its claims trimmed, passing on every claim by default', () => {
    expect(StationJudge.of(JUDGE)).toMatchObject({
      claims: ['It adds a test.', 'It touches one file.'],
      passThreshold: 1,
    });
  });

  it('takes a pass threshold above 0 up to 1', () => {
    expect(() =>
      StationJudge.of({ ...JUDGE, passThreshold: 0.01 }),
    ).not.toThrow();
    expect(() => StationJudge.of({ ...JUDGE, passThreshold: 1 })).not.toThrow();
  });

  it('is the same judge as another with the same claims and pass threshold', () => {
    const judge = StationJudge.of(JUDGE);

    expect(judge.equals(StationJudge.of({ ...JUDGE }))).toBe(true);
    expect(
      judge.equals(StationJudge.of({ ...JUDGE, passThreshold: 0.5 })),
    ).toBe(false);
    expect(
      judge.equals(StationJudge.of({ ...JUDGE, claims: ['It adds a test.'] })),
    ).toBe(false);
  });

  it('versions its criteria by its claims and pass threshold together', () => {
    expect(StationJudge.of(JUDGE).criteria).not.toBe(
      StationJudge.of({ ...JUDGE, claims: ['It adds a test.'] }).criteria,
    );
    expect(StationJudge.of(JUDGE).criteria).not.toBe(
      StationJudge.of({ ...JUDGE, passThreshold: 0.5 }).criteria,
    );
    expect(
      StationJudge.of(JUDGE).equals(
        StationJudge.of({ ...JUDGE, passThreshold: 1 }),
      ),
    ).toBe(true);
  });

  it.each([
    ['claims', { claims: [] }],
    ['claims', { claims: Array.from({ length: 21 }, () => 'A claim.') }],
    ['claims', { claims: ['x'.repeat(501)] }],
    ['claims', { claims: ['   '] }],
    ['passThreshold', { passThreshold: 1.5 }],
    ['passThreshold', { passThreshold: 0 }],
    ['passThreshold', { passThreshold: -0.5 }],
    ['mustHold', { mustHold: ['It is not a claim.'] }],
    ['mustHold', { mustHold: ['It adds a test.', 'It adds a test.'] }],
  ] as const)('rejects a %s it cannot judge by, naming it', (field, over) => {
    const error = errorOf(over);

    expect(error).toBeInstanceOf(InvalidStationJudgeError);
    if (!(error instanceof InvalidStationJudgeError)) {
      throw new Error('expected InvalidStationJudgeError');
    }
    expect(error.field).toBe(field);
  });

  it('changes its rubric version with must-hold claims, and keeps it without them (DOP-66)', () => {
    const sha = (text: string) => text;
    const plain = StationJudge.of(JUDGE);
    const holding = StationJudge.of({
      ...JUDGE,
      mustHold: [' It touches one file. '],
    });

    expect(plain.criteria).toBe(
      JSON.stringify({
        claims: ['It adds a test.', 'It touches one file.'],
        passThreshold: 1,
      }),
    );
    expect(StationJudge.of({ ...JUDGE, mustHold: [] }).rubricVersion(sha)).toBe(
      plain.rubricVersion(sha),
    );
    expect(holding.mustHold).toEqual(['It touches one file.']);
    expect(
      StationJudge.of({
        ...JUDGE,
        mustHold: ['It touches one file.', 'It adds a test.'],
      }).criteria,
    ).toBe(
      StationJudge.of({
        ...JUDGE,
        mustHold: ['It adds a test.', 'It touches one file.'],
      }).criteria,
    );
    expect(holding.rubricVersion(sha)).not.toBe(plain.rubricVersion(sha));
    expect(holding.equals(plain)).toBe(false);
  });
});
