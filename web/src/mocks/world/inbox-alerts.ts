import type { StationAlertFiringResponseDto } from '@/lib/api';
import { ALERT_ID, COST_ALERT_ID } from '@/mocks/world/inbox';
import {
  ALERT_OVER,
  ALERT_RISES_BY,
  ALERT_STATION,
  type AlertFiring,
  alertFiring,
  COST_ALERT_ABOVE,
  COST_ALERT_OVER,
  costAlertFiring,
} from '@/mocks/world/inbox-alert';
import { lineOfStation, minutesAfter } from '@/mocks/world/inbox-places';
import type { HistoryRun } from '@/mocks/world/insights-history';

const rounded = (value: number) => Math.round(value * 100) / 100;

const endOf = (run: HistoryRun) => run.endedAt;

const firingFrom = (
  alertId: string,
  firing: AlertFiring,
  rule: StationAlertFiringResponseDto['rule'],
  currency: string | null,
): StationAlertFiringResponseDto => {
  const { run, value, baseline, resolved, series } = firing;
  const by = baseline === null ? null : rounded(value - baseline);

  return {
    alertId,
    lineId: lineOfStation(ALERT_STATION),
    stationId: ALERT_STATION,
    rule,
    value: rounded(value),
    baseline: baseline === null ? null : rounded(baseline),
    change:
      by === null
        ? null
        : {
            unit: 'points',
            by: Math.abs(by),
            fromZero: baseline === 0,
            direction: by >= 0 ? 'up' : 'down',
            tone: by >= 0 ? 'bad' : 'good',
          },
    runId: run.runId,
    taskId: run.taskId,
    firedAt: minutesAfter(endOf(run), 2),
    insightsPeriod: '30d',
    resolvedAt: resolved ? endOf(resolved) : null,
    currency,
    timedOut: 0,
    series: series.map((point) => ({
      runId: point.run.runId,
      endedAt: endOf(point.run),
      value: point.value === null ? null : rounded(point.value),
    })),
  };
};

export const seedAlerts = (): Record<string, StationAlertFiringResponseDto> => {
  const sentBack = alertFiring();
  const cost = costAlertFiring();

  return {
    ...(sentBack && {
      [ALERT_ID]: firingFrom(
        ALERT_ID,
        sentBack,
        {
          measure: 'sent_back_rate',
          risesBy: ALERT_RISES_BY,
          fallsBy: null,
          above: null,
          below: null,
          over: ALERT_OVER,
        },
        null,
      ),
    }),
    ...(cost && {
      [COST_ALERT_ID]: firingFrom(
        COST_ALERT_ID,
        cost,
        {
          measure: 'cost_per_run',
          risesBy: null,
          fallsBy: null,
          above: COST_ALERT_ABOVE,
          below: null,
          over: COST_ALERT_OVER,
        },
        'USD',
      ),
    }),
  };
};
