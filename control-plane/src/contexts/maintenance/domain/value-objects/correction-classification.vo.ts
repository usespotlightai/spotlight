import { InvalidCorrectionError } from '@maintenance/domain/exceptions/invalid-correction.error';
import type { CorrectionPatternType } from '@maintenance/domain/value-objects/pattern-type';

const KEY = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

const MAX_KEY = 80;

const MAX_SUMMARY = 300;

export type CorrectionClassification =
  | { readonly verdict: 'none' }
  | {
      readonly verdict: 'pattern';
      readonly key: string;
      readonly summary: string;
      readonly type: CorrectionPatternType;
    };

export const NOT_A_PATTERN: CorrectionClassification = { verdict: 'none' };

export const patternClassification = (input: {
  key: string;
  summary: string;
  type: CorrectionPatternType;
}): CorrectionClassification => {
  const key = input.key.trim().toLowerCase();
  const summary = input.summary.trim();

  if (!KEY.test(key) || key.length > MAX_KEY) {
    throw new InvalidCorrectionError(
      `names its pattern by a lowercase key of at most ${MAX_KEY} characters, words joined by hyphens`,
    );
  }

  if (!summary || summary.length > MAX_SUMMARY) {
    throw new InvalidCorrectionError(
      `sums up its pattern in at most ${MAX_SUMMARY} characters`,
    );
  }

  return { verdict: 'pattern', key, summary, type: input.type };
};
