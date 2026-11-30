import type { PatternType } from '@maintenance/domain/value-objects/pattern-type';

export const USAGE_DETECTORS = ['cost-outlier', 'unused-skill'] as const;

export type UsageDetector = (typeof USAGE_DETECTORS)[number];

interface UsageEvidenceMinimum {
  readonly runs: number;
  readonly tasks: number;
}

export type UsageSubject = 'skill';

export interface UsageDetectorRule {
  readonly type: PatternType;
  readonly subject: UsageSubject | null;
  readonly evidence: UsageEvidenceMinimum;
  readonly settleRuns: number;
  readonly settleOnNewConfigWithinMs: number;
}

export const USAGE_DETECTOR_RULES: Readonly<
  Record<UsageDetector, UsageDetectorRule>
> = {
  'cost-outlier': {
    type: 'station',
    subject: null,
    evidence: { runs: 5, tasks: 2 },
    settleRuns: 10,
    settleOnNewConfigWithinMs: 14 * 24 * 60 * 60 * 1000,
  },
  'unused-skill': {
    type: 'station',
    subject: 'skill',
    evidence: { runs: 30, tasks: 2 },
    settleRuns: 30,
    settleOnNewConfigWithinMs: 14 * 24 * 60 * 60 * 1000,
  },
};

export const everyRunCountsAt = (
  detector: UsageDetector,
  fixingSince: Date,
): Date =>
  new Date(
    fixingSince.getTime() +
      USAGE_DETECTOR_RULES[detector].settleOnNewConfigWithinMs,
  );
