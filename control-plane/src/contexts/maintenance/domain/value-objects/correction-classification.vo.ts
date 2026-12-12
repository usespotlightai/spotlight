import { InvalidCorrectionError } from '@maintenance/domain/exceptions/invalid-correction.error';
import type { PatternConcern } from '@maintenance/domain/value-objects/pattern-concern';
import type { CorrectionPatternType } from '@maintenance/domain/value-objects/pattern-type';

const KEY = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

const MAX_KEY = 80;

const MAX_SUMMARY = 300;

export const MAX_PATTERNS_OF_A_CORRECTION = 3;

export interface PatternNaming {
  readonly key: string;
  readonly summary: string;
  readonly type: CorrectionPatternType;
  // A change unless the grouper says the mistake is in the pull request's own text.
  readonly concerns?: PatternConcern;
}

export type CorrectionClassification =
  | { readonly verdict: 'none' }
  | {
      readonly verdict: 'pattern';
      readonly patterns: readonly PatternNaming[];
    };

export const NOT_A_PATTERN: CorrectionClassification = { verdict: 'none' };

const patternKeyOf = (raw: string): string => {
  const key = raw.trim().toLowerCase();

  if (!KEY.test(key) || key.length > MAX_KEY) {
    throw new InvalidCorrectionError(
      `names its pattern by a lowercase key of at most ${MAX_KEY} characters, words joined by hyphens`,
    );
  }

  return key;
};

const namingOf = (input: PatternNaming): PatternNaming => {
  const summary = input.summary.trim();

  if (!summary || summary.length > MAX_SUMMARY) {
    throw new InvalidCorrectionError(
      `sums up its pattern in at most ${MAX_SUMMARY} characters`,
    );
  }

  return {
    key: patternKeyOf(input.key),
    summary,
    type: input.type,
    ...(input.concerns ? { concerns: input.concerns } : {}),
  };
};

export const patternClassification = (
  named: PatternNaming | readonly PatternNaming[],
): CorrectionClassification => {
  const patterns = ([] as readonly PatternNaming[])
    .concat(named)
    .map(namingOf)
    .filter(
      (each, index, all) =>
        all.findIndex((other) => other.key === each.key) === index,
    );

  if (patterns.length === 0) {
    throw new InvalidCorrectionError('names at least one pattern');
  }

  if (patterns.length > MAX_PATTERNS_OF_A_CORRECTION) {
    throw new InvalidCorrectionError(
      `names at most ${MAX_PATTERNS_OF_A_CORRECTION} patterns`,
    );
  }

  return { verdict: 'pattern', patterns };
};

// The classification with each pattern's copy carrying what the pattern itself is about: a known pattern keeps the concerns it has, whatever the grouper said of it this time (R11-P3-47).
export const concernedAs = (
  classification: CorrectionClassification,
  concernOf: (key: string) => PatternConcern | undefined,
): CorrectionClassification =>
  classification.verdict === 'pattern'
    ? {
        verdict: 'pattern',
        patterns: classification.patterns.map((each) => {
          const concerns = concernOf(each.key) ?? each.concerns;

          return concerns ? { ...each, concerns } : each;
        }),
      }
    : classification;
