import type { StationAlertResponseDto } from '@/lib/api';
import { LANGUAGE, t } from '@/lib/i18n';
import { amountIn } from '@/lib/inbox';

export type AlertRule = StationAlertResponseDto;

export type AlertMeasure = AlertRule['measure'];

const MEASURES: Record<AlertMeasure, string> = {
  sent_back_rate: t('stations.stationMonitoring.measure.sentBackRate'),
  accepted_rate: t('stations.stationMonitoring.measure.acceptedRate'),
  checks_failed_rate: t('stations.stationMonitoring.measure.checksFailedRate'),
  failed_rate: t('stations.stationMonitoring.measure.failedRate'),
  merged_rate: t('stations.stationMonitoring.measure.mergedRate'),
  cost_per_run: t('stations.stationMonitoring.measure.costPerRun'),
};

export const alertMeasureLabel = (measure: AlertMeasure): string =>
  MEASURES[measure];

const PERCENT = new Intl.NumberFormat(LANGUAGE, {
  style: 'percent',
  maximumFractionDigits: 1,
});

export const sharePercent = (share: number): string => PERCENT.format(share);

const amountOf = (
  alert: AlertRule,
  amount: number,
  currency: string | null,
): string =>
  alert.measure === 'cost_per_run'
    ? amountIn(amount, currency)
    : sharePercent(amount);

const pointsText = (share: number): string => {
  const points = Math.round(share * 1000) / 10;

  return t('stations.stationMonitoring.points', { count: points });
};

const overRuns = (over: number): string =>
  t('stations.stationMonitoring.windowOfRuns', { count: over });

const changeOverRuns = (over: number): string =>
  t('stations.stationMonitoring.changeOverRuns', { count: over });

type AlertCondition = 'rises' | 'falls' | 'above' | 'below';

export type AlertRow = {
  readonly measure: string;
  readonly change: string;
  readonly window: string;
};

type AlertReading = {
  readonly condition: AlertCondition;
  readonly threshold: number;
};

const readingOf = (alert: AlertRule): AlertReading => {
  if (alert.risesBy !== null) {
    return { condition: 'rises', threshold: alert.risesBy };
  }
  if (alert.fallsBy !== null) {
    return { condition: 'falls', threshold: alert.fallsBy };
  }
  if (alert.below !== null) {
    return { condition: 'below', threshold: alert.below };
  }

  return { condition: 'above', threshold: alert.above ?? 0 };
};

const isChange = (condition: AlertCondition): boolean =>
  condition === 'rises' || condition === 'falls';

const formatThreshold = (
  alert: AlertRule,
  { condition, threshold }: AlertReading,
  currency: string | null,
): string => {
  if (!isChange(condition)) {
    return amountOf(alert, threshold, currency);
  }

  return alert.measure === 'cost_per_run'
    ? amountIn(threshold, currency)
    : pointsText(threshold);
};

const CONDITION_TEXT: Record<AlertCondition, (threshold: string) => string> = {
  rises: (threshold) =>
    t('stations.stationMonitoring.condition.rises', { threshold }),
  falls: (threshold) =>
    t('stations.stationMonitoring.condition.falls', { threshold }),
  below: (threshold) =>
    t('stations.stationMonitoring.condition.below', { threshold }),
  above: (threshold) =>
    t('stations.stationMonitoring.condition.above', { threshold }),
};

export const alertRow = (
  alert: AlertRule,
  currency: string | null = null,
): AlertRow => {
  const reading = readingOf(alert);

  return {
    measure: MEASURES[alert.measure],
    change: CONDITION_TEXT[reading.condition](
      formatThreshold(alert, reading, currency),
    ),
    window: isChange(reading.condition)
      ? changeOverRuns(alert.over)
      : overRuns(alert.over),
  };
};

export const alertPhrase = (
  alert: AlertRule,
  currency: string | null = null,
): string => {
  const { measure, change, window } = alertRow(alert, currency);

  return t('stations.stationMonitoring.alertRule', {
    measure: measure.toLowerCase(),
    change,
    window,
  });
};
