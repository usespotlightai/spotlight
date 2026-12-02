import { InvalidCorrectionError } from '@maintenance/domain/exceptions/invalid-correction.error';
import {
  MAX_PATTERNS_OF_A_CORRECTION,
  patternClassification,
} from '@maintenance/domain/value-objects/correction-classification.vo';
import { describe, expect, it } from 'vitest';

const named = (key: string) => ({
  key,
  summary: `The agent makes the ${key} mistake`,
  type: 'codebase' as const,
});

describe('a correction classification', () => {
  it('names every mistake a correction points out, each once', () => {
    expect(
      patternClassification([
        named('Vague-Not-Found'),
        named('usage-line-format'),
        named('vague-not-found'),
      ]),
    ).toEqual({
      verdict: 'pattern',
      patterns: [
        {
          ...named('vague-not-found'),
          summary: named('Vague-Not-Found').summary,
        },
        named('usage-line-format'),
      ],
    });
  });

  it('names at least one pattern and at most a few', () => {
    expect(() => patternClassification([])).toThrow(InvalidCorrectionError);
    expect(() =>
      patternClassification(
        Array.from({ length: MAX_PATTERNS_OF_A_CORRECTION + 1 }, (_, index) =>
          named(`mistake-${index}`),
        ),
      ),
    ).toThrow(InvalidCorrectionError);
  });

  it('refuses a key that is not lowercase words joined by hyphens', () => {
    expect(() => patternClassification(named('not a key'))).toThrow(
      InvalidCorrectionError,
    );
  });
});
