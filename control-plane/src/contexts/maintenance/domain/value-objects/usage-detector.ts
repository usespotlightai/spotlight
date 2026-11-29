import type { PatternType } from '@maintenance/domain/value-objects/pattern-type';

const DAY_MS = 24 * 60 * 60 * 1000;

export const STATION_USAGE_DETECTORS = [
  'cost-outlier',
  'unused-skill',
] as const;

export type StationUsageDetector = (typeof STATION_USAGE_DETECTORS)[number];

export const USAGE_DETECTORS = [
  ...STATION_USAGE_DETECTORS,
  'hand-off-bounce',
] as const;

export type UsageDetector = (typeof USAGE_DETECTORS)[number];

interface UsageEvidenceMinimum {
  readonly runs: number;
  readonly tasks: number;
}

export interface RunsSettleWindow {
  readonly kind: 'runs';
  readonly runs: number;
  readonly onNewConfigWithinMs: number;
}

export interface TimeSettleWindow {
  readonly kind: 'time';
  readonly withinMs: number;
}

export type UsageSettleWindow = RunsSettleWindow | TimeSettleWindow;

export type UsageSubject = 'none' | 'skill' | 'station';

export interface UsageDetectorRule {
  readonly type: PatternType;
  readonly subject: UsageSubject;
  readonly evidence: UsageEvidenceMinimum;
  readonly settle: UsageSettleWindow;
}

interface StationUsageDetectorRule extends UsageDetectorRule {
  readonly settle: RunsSettleWindow;
}

export const USAGE_DETECTOR_RULES = {
  'cost-outlier': {
    type: 'station',
    subject: 'none',
    evidence: { runs: 5, tasks: 2 },
    settle: { kind: 'runs', runs: 10, onNewConfigWithinMs: 14 * DAY_MS },
  },
  'unused-skill': {
    type: 'station',
    subject: 'skill',
    evidence: { runs: 30, tasks: 2 },
    settle: { kind: 'runs', runs: 30, onNewConfigWithinMs: 14 * DAY_MS },
  },
  'hand-off-bounce': {
    type: 'process',
    subject: 'station',
    evidence: { runs: 3, tasks: 3 },
    settle: { kind: 'time', withinMs: 14 * DAY_MS },
  },
} as const satisfies Readonly<Record<UsageDetector, UsageDetectorRule>> &
  Readonly<Record<StationUsageDetector, StationUsageDetectorRule>>;

export const isStationUsageDetector = (
  detector: UsageDetector,
): detector is StationUsageDetector =>
  STATION_USAGE_DETECTORS.some((each) => each === detector);

export const everyRunCountsAt = (
  window: RunsSettleWindow,
  fixingSince: Date,
): Date => new Date(fixingSince.getTime() + window.onNewConfigWithinMs);

export const settlesAt = (window: TimeSettleWindow, fixingSince: Date): Date =>
  new Date(fixingSince.getTime() + window.withinMs);
