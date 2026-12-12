import type {
  ChangeMeasureOutcomeResponseDto,
  ConfigChangeOutcomeResponseDto,
  InsightsConfigChangeOutcomesResponseDto,
} from '@/lib/api';
import { changesOf } from '@/mocks/world/insights-changes';
import { CURRENCY, type PeriodName } from '@/mocks/world/insights-measures';

const WINDOW_RUNS = 10;

const COLLECTED = 4;

const SUPERSEDED_AT = 3;

const CLOSED_AFTER_MS = 3 * 86_400_000;

export const WORSE_MEASURES: readonly ChangeMeasureOutcomeResponseDto[] = [
  {
    measure: 'follow-ups-per-run',
    before: 0.4,
    after: 1.3,
    difference: { estimate: 0.9, low: 0.3, high: 1.5 },
    verdict: 'worse',
    uncompared: null,
    currency: null,
    runsBefore: 30,
    runsAfter: 10,
    likeWithLike: true,
  },
  {
    measure: 'sent-back-or-held-rate',
    before: 0.2,
    after: 0.3,
    difference: { estimate: 0.1, low: -0.2, high: 0.4 },
    verdict: 'no-clear-difference',
    uncompared: null,
    currency: null,
    runsBefore: 30,
    runsAfter: 10,
    likeWithLike: true,
  },
  {
    measure: 'cost-per-successful-run',
    before: 1.8,
    after: 1.2,
    difference: { estimate: -0.6, low: -1.1, high: -0.2 },
    verdict: 'better',
    uncompared: null,
    currency: CURRENCY,
    runsBefore: 24,
    runsAfter: 7,
    likeWithLike: true,
  },
  {
    measure: 'asked-a-person-rate',
    before: 0.03,
    after: 0.9,
    difference: { estimate: 0.87, low: 0.67, high: 1 },
    verdict: 'worse',
    uncompared: null,
    currency: null,
    runsBefore: 30,
    runsAfter: 10,
    likeWithLike: true,
  },
  {
    measure: 'run-time',
    before: 20_000,
    after: 264_000,
    difference: { estimate: 244_000, low: 198_000, high: 290_000 },
    verdict: 'worse',
    uncompared: null,
    currency: null,
    runsBefore: 30,
    runsAfter: 10,
    likeWithLike: true,
  },
];

export const UNCOMPARED_MEASURES: readonly ChangeMeasureOutcomeResponseDto[] =
  WORSE_MEASURES.map((each) => ({
    ...each,
    before: each.measure === 'cost-per-successful-run' ? null : each.before,
    after: each.measure === 'cost-per-successful-run' ? null : each.after,
    difference: null,
    verdict: null,
    uncompared: 'few-runs-before',
    currency: null,
    runsBefore: 6,
    runsAfter: 10,
    likeWithLike: false,
  }));

export const RESTORED_MEASURES: readonly ChangeMeasureOutcomeResponseDto[] =
  WORSE_MEASURES.map((each) => ({
    ...each,
    after: each.before,
    difference: { estimate: 0, low: -0.1, high: 0.1 },
    verdict: 'no-clear-difference',
  }));

export const SUPERSEDED_MEASURES: readonly ChangeMeasureOutcomeResponseDto[] =
  WORSE_MEASURES.map((each) => ({
    ...each,
    difference: null,
    verdict: null,
    uncompared: 'superseded',
    runsAfter: SUPERSEDED_AT,
  }));

const closedMeasuresAt = (
  at: number,
): readonly ChangeMeasureOutcomeResponseDto[] => {
  if (at % 3 === 2) {
    return RESTORED_MEASURES;
  }

  return at % 2 === 1 ? WORSE_MEASURES : UNCOMPARED_MEASURES;
};

export const configChangeOutcomesOf = (
  teamId: string,
  name: PeriodName,
): InsightsConfigChangeOutcomesResponseDto => {
  const changes = changesOf(teamId, name);
  const outcomes: ConfigChangeOutcomeResponseDto[] = changes.markers.map(
    (marker, at) => {
      const collecting = at === 0;
      const superseded = at === 1;
      const closedAt = new Date(
        Date.parse(marker.firstRunAt) + CLOSED_AFTER_MS,
      ).toISOString();

      if (superseded) {
        return {
          id: `outcome-${marker.stationId}-${marker.runId}`,
          lineId: marker.lineId,
          stationId: marker.stationId,
          runId: marker.runId,
          tookEffectAt: marker.firstRunAt,
          pullRequest: null,
          window: 'superseded',
          collected: SUPERSEDED_AT,
          windowRuns: WINDOW_RUNS,
          closedAt,
          baseline: 'previous-config',
          measures: [...SUPERSEDED_MEASURES],
        };
      }

      return {
        id: `outcome-${marker.stationId}-${marker.runId}`,
        lineId: marker.lineId,
        stationId: marker.stationId,
        runId: marker.runId,
        tookEffectAt: marker.firstRunAt,
        pullRequest: null,
        window: collecting ? 'collecting' : 'closed',
        collected: collecting ? COLLECTED : WINDOW_RUNS,
        windowRuns: WINDOW_RUNS,
        closedAt: collecting ? null : closedAt,
        baseline: collecting
          ? null
          : at % 3 === 2
            ? 'restored-config'
            : 'previous-config',
        measures: collecting ? [] : [...closedMeasuresAt(at)],
      };
    },
  );

  return { period: changes.period, outcomes };
};
