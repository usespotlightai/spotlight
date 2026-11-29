import type {
  CorrectionPatternDetailResponseDto,
  CorrectionPatternResponseDto,
  CorrectionResponseDto,
  LineMaintenanceResponseDto,
} from '@/lib/api';
import { daysAgo, hoursAgo } from '@/mocks/clock';
import {
  DELIVERY_ID,
  EXPERIMENTS_ID,
  INCIDENTS_ID,
  perWorld,
} from '@/mocks/world';

export const PATTERN_ID = 'pattern_null_check';

export const FIXING_PATTERN_ID = 'pattern_retry_after';

const FIX_TASK_ID = 'task_retry_after';

export type PatternRecord = {
  pattern: CorrectionPatternResponseDto;
  corrections: CorrectionResponseDto[];
};

const pattern = (
  over: Pick<
    CorrectionPatternResponseDto,
    'id' | 'key' | 'summary' | 'type' | 'state' | 'corrections' | 'tasks'
  > &
    Partial<CorrectionPatternResponseDto>,
): CorrectionPatternResponseDto => ({
  lineId: DELIVERY_ID,
  rank: over.corrections * over.tasks,
  recentCorrections: over.corrections,
  recentTasks: over.tasks,
  lastCorrectedAt: hoursAgo(5),
  surfacedAt: hoursAgo(5),
  fixingSince: null,
  dismissedUntil: null,
  route: null,
  historyCheck: null,
  fix: null,
  ...over,
});

const correction = (
  over: Pick<CorrectionResponseDto, 'id' | 'taskId' | 'source'> &
    Partial<CorrectionResponseDto>,
): CorrectionResponseDto => ({
  text: null,
  repository: null,
  path: null,
  lineStart: null,
  lineEnd: null,
  before: null,
  after: null,
  at: hoursAgo(5),
  checked: null,
  ...over,
});

const seed = (): Record<string, PatternRecord> => ({
  [PATTERN_ID]: {
    pattern: pattern({
      id: PATTERN_ID,
      key: 'missing-null-check',
      summary: 'Agents read optional settings without a null check',
      type: 'codebase',
      state: 'surfaced',
      corrections: 3,
      tasks: 2,
    }),
    corrections: [
      correction({
        id: 'correction_1',
        taskId: 'task_checkout',
        source: 'review-comment',
        text: 'The timeout can be null here, so check it before you add it.',
        repository: 'acme/api',
        path: 'src/checkout/settings.ts',
        lineStart: 41,
        lineEnd: 44,
        at: daysAgo(3),
      }),
      correction({
        id: 'correction_2',
        taskId: 'task_checkout',
        source: 'push',
        repository: 'acme/api',
        path: 'src/checkout/settings.ts',
        before: '3f1c2ab',
        after: '9d04e71',
        at: daysAgo(3),
      }),
      correction({
        id: 'correction_3',
        taskId: 'task_rate_limits',
        source: 'message',
        text: 'Same as last time: the retry count is optional.',
        at: hoursAgo(5),
      }),
    ],
  },
  pattern_tests_first: {
    pattern: pattern({
      id: 'pattern_tests_first',
      lineId: EXPERIMENTS_ID,
      key: 'run-tests-first',
      summary: 'Agents open a pull request before the tests pass',
      type: 'process',
      state: 'surfaced',
      corrections: 3,
      tasks: 3,
    }),
    corrections: [
      correction({
        id: 'correction_5',
        taskId: 'task_pricing_toggle',
        source: 'message',
        text: 'Please run the tests before you open the pull request.',
        at: daysAgo(2),
      }),
    ],
  },
  [FIXING_PATTERN_ID]: {
    pattern: pattern({
      id: FIXING_PATTERN_ID,
      key: 'retry-after-in-seconds',
      summary: 'Agents read Retry-After as milliseconds',
      type: 'codebase',
      state: 'fixing',
      corrections: 4,
      tasks: 3,
      surfacedAt: daysAgo(12),
      fixingSince: daysAgo(4),
      route: { kind: 'task', taskId: FIX_TASK_ID, memoryId: null },
      historyCheck: {
        command: 'npm run lint',
        at: daysAgo(5),
        caught: 3,
        missed: 0,
        tooWide: 0,
        notCheckable: 1,
      },
      fix: { before: 0.31, after: 0.12, verdict: 'better' },
    }),
    corrections: [
      correction({
        id: 'correction_4',
        taskId: 'task_retries',
        source: 'sent-back',
        text: 'Retry-After is in seconds. This waits a thousand times too short.',
        at: daysAgo(14),
        checked: 'caught',
      }),
    ],
  },
});

export const correctionPatterns = perWorld(
  (kind): Record<string, PatternRecord> => (kind === 'empty' ? {} : seed()),
);

const MAX_OPEN = 2;

export const lineMaintenanceOf = (
  lineId: string,
  records: readonly PatternRecord[],
): LineMaintenanceResponseDto => {
  const patterns = records
    .map((each) => each.pattern)
    .filter((each) => each.lineId === lineId);

  const needsStation = lineId === INCIDENTS_ID;

  return {
    lineId,
    enabled: !needsStation,
    automatic: false,
    maxOpen: MAX_OPEN,
    open: patterns.filter((each) => each.state === 'filed').length,
    station: needsStation ? null : 'Implementation',
    needsStation,
    spend: {
      month: '2026-11',
      spentUsd: 0.42,
      capUsd: 5,
      unpriced: 0,
      estimated: 0,
    },
    correctionRate: { before: 0.31, after: 0.18, verdict: 'better' },
    measures: {
      filed: patterns.filter((each) => each.route !== null).length,
      dismissed: patterns.filter((each) => each.state === 'dismissed').length,
      merged: patterns.filter((each) => each.state === 'fixing').length,
      closed: 0,
      caught: 3,
      checked: 3,
    },
    patterns,
  };
};

const filingBlockOf = (
  pattern: CorrectionPatternResponseDto,
  records: readonly PatternRecord[],
): CorrectionPatternDetailResponseDto['filingBlock'] => {
  if (pattern.state !== 'surfaced') {
    return 'not-waiting';
  }
  if (pattern.type !== 'codebase') {
    return null;
  }

  const line = lineMaintenanceOf(pattern.lineId, records);

  if (line.station === null) {
    return 'no-station';
  }

  return line.open >= line.maxOpen ? 'slots-full' : null;
};

export const patternDetailOf = (
  record: PatternRecord,
  records: readonly PatternRecord[],
): CorrectionPatternDetailResponseDto => ({
  ...record,
  filingBlock: filingBlockOf(record.pattern, records),
});
