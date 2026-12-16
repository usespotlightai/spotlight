import { DIGEST_PART_SHAPES } from '@maintenance/domain/value-objects/digest-shape';
import type { PatternFilingKind } from '@maintenance/domain/value-objects/pattern-route';
import type { PatternType } from '@maintenance/domain/value-objects/pattern-type';

export const DAY_MS = 24 * 60 * 60 * 1000;

export const USAGE_RUNS_DETECTORS = [
  'cost-outlier',
  'unused-skill',
  'context-pressure',
] as const;

export type UsageRunsDetector = (typeof USAGE_RUNS_DETECTORS)[number];

export const USAGE_DETECTORS = [
  ...USAGE_RUNS_DETECTORS,
  'hand-off-bounce',
  'checks-after-hand-over',
  'needless-ask',
  'failing-tool-call',
  'ineffective-memory',
  'retry-loop',
  'slow-setup',
  'rediscovery',
  'wasted-order',
] as const;

export type UsageDetector = (typeof USAGE_DETECTORS)[number];

interface UsageEvidenceMinimum {
  readonly runs: number;
  readonly tasks: number;
  readonly mostUnread?: number;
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

interface ReviewSettleWindow {
  readonly kind: 'review';
}

export type UsageSettleWindow =
  | RunsSettleWindow
  | TimeSettleWindow
  | ReviewSettleWindow;

export type UsageSubject =
  | 'none'
  | 'config-part'
  | 'station'
  | 'check'
  | 'tool'
  | 'memory'
  | 'sequence';

export interface UsageDetectorRule {
  readonly type: PatternType;
  readonly subject: UsageSubject;
  readonly evidence: UsageEvidenceMinimum;
  readonly settle: UsageSettleWindow;
  readonly comebackAt?: number;
}

const MEMORY_DETECTORS = ['ineffective-memory', 'rediscovery'] as const;

type MemoryDetector = (typeof MEMORY_DETECTORS)[number];

interface MemoryDetectorRule extends UsageDetectorRule {
  readonly type: 'memory';
  readonly files: Extract<PatternFilingKind, 'memory' | 'memory-change'>;
}

interface UsageRunsDetectorRule extends UsageDetectorRule {
  readonly settle: RunsSettleWindow;
}

export const DIGEST_DETECTORS = ['failing-tool-call', 'retry-loop'] as const;

export type DigestDetector = (typeof DIGEST_DETECTORS)[number];

interface DigestDetectorRule extends UsageDetectorRule {
  readonly evidence: Required<UsageEvidenceMinimum>;
  readonly settle: TimeSettleWindow;
}

export const DIGEST_READERS = [
  ...DIGEST_DETECTORS,
  'slow-setup',
  'rediscovery',
  'wasted-order',
] as const;

type DigestReader = (typeof DIGEST_READERS)[number];

interface DigestReaderRule {
  readonly digestShape: number;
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
    subject: 'config-part',
    evidence: { runs: 30, tasks: 2 },
    settle: { kind: 'runs', runs: 30, onNewConfigWithinMs: 14 * DAY_MS },
  },
  'context-pressure': {
    type: 'station',
    subject: 'none',
    evidence: { runs: 5, tasks: 2 },
    settle: { kind: 'runs', runs: 10, onNewConfigWithinMs: 14 * DAY_MS },
  },
  'hand-off-bounce': {
    type: 'process',
    subject: 'station',
    evidence: { runs: 3, tasks: 3 },
    settle: { kind: 'time', withinMs: 14 * DAY_MS },
  },
  'checks-after-hand-over': {
    type: 'codebase',
    subject: 'check',
    evidence: { runs: 3, tasks: 3 },
    settle: { kind: 'time', withinMs: 14 * DAY_MS },
  },
  'needless-ask': {
    type: 'station',
    subject: 'none',
    evidence: { runs: 5, tasks: 3 },
    settle: { kind: 'time', withinMs: 14 * DAY_MS },
  },
  'failing-tool-call': {
    type: 'codebase',
    subject: 'tool',
    evidence: { runs: 3, tasks: 3, mostUnread: 0.25 },
    settle: { kind: 'time', withinMs: 14 * DAY_MS },
    digestShape: DIGEST_PART_SHAPES.failures,
  },
  'ineffective-memory': {
    type: 'memory',
    subject: 'memory',
    evidence: { runs: 10, tasks: 2 },
    settle: { kind: 'review' },
    files: 'memory-change',
  },
  'retry-loop': {
    type: 'codebase',
    subject: 'tool',
    evidence: { runs: 3, tasks: 3, mostUnread: 0.25 },
    settle: { kind: 'time', withinMs: 14 * DAY_MS },
    digestShape: DIGEST_PART_SHAPES.loops,
  },
  'slow-setup': {
    type: 'codebase',
    subject: 'none',
    evidence: { runs: 10, tasks: 3 },
    settle: { kind: 'runs', runs: 10, onNewConfigWithinMs: 0 },
    comebackAt: 75,
    digestShape: DIGEST_PART_SHAPES.setup,
  },
  rediscovery: {
    type: 'memory',
    subject: 'none',
    evidence: { runs: 10, tasks: 3 },
    settle: { kind: 'runs', runs: 10, onNewConfigWithinMs: 0 },
    comebackAt: 90,
    digestShape: DIGEST_PART_SHAPES.shellLookups,
    files: 'memory',
  },
  'wasted-order': {
    type: 'station',
    subject: 'sequence',
    evidence: { runs: 10, tasks: 3 },
    settle: { kind: 'runs', runs: 10, onNewConfigWithinMs: 0 },
    comebackAt: 90,
    digestShape: DIGEST_PART_SHAPES.shellLookups,
  },
} as const satisfies Readonly<Record<UsageDetector, UsageDetectorRule>> &
  Readonly<Record<UsageRunsDetector, UsageRunsDetectorRule>> &
  Readonly<Record<DigestDetector, DigestDetectorRule>> &
  Readonly<Record<DigestReader, DigestReaderRule>> &
  Readonly<Record<MemoryDetector, MemoryDetectorRule>>;

type RulesOf = typeof USAGE_DETECTOR_RULES;

export type TaskDetector = {
  [Detector in UsageDetector]: RulesOf[Detector]['type'] extends 'codebase'
    ? Detector
    : never;
}[UsageDetector];

export const filesTasks = (detector: UsageDetector): detector is TaskDetector =>
  USAGE_DETECTOR_RULES[detector].type === 'codebase';

export const isUsageRunsDetector = (
  detector: UsageDetector,
): detector is UsageRunsDetector =>
  USAGE_RUNS_DETECTORS.some((each) => each === detector);

const isMemoryDetector = (
  detector: UsageDetector,
): detector is MemoryDetector =>
  MEMORY_DETECTORS.some((each) => each === detector);

export const memoryRouteOf = (detector: UsageDetector): PatternFilingKind =>
  isMemoryDetector(detector)
    ? USAGE_DETECTOR_RULES[detector].files
    : 'memory-change';

export const COMEBACK_TIMES = 2;

export const comebackMeasureOf = (
  detector: UsageDetector,
  threshold: number,
): number => {
  const rule: UsageDetectorRule = USAGE_DETECTOR_RULES[detector];

  return rule.comebackAt ?? threshold * COMEBACK_TIMES;
};

export const everyRunCountsAt = (
  window: RunsSettleWindow,
  fixingSince: Date,
): Date => new Date(fixingSince.getTime() + window.onNewConfigWithinMs);

export const settlesAt = (window: TimeSettleWindow, fixingSince: Date): Date =>
  new Date(fixingSince.getTime() + window.withinMs);
