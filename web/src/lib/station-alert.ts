import type { StationAlertFiringResponseDto } from '@/lib/api';
import { t } from '@/lib/i18n';
import { amountIn } from '@/lib/inbox';
import { formatShare, insightsPath, stationAnchor } from '@/lib/insights';
import {
  alertMeasureLabel,
  alertPhrase,
  alertRow,
} from '@/lib/station-monitoring';

export type StationAlertFiring = StationAlertFiringResponseDto;

export type AlertPoint = StationAlertFiring['series'][number];

type Measure = StationAlertFiring['rule']['measure'];

export const formatMeasureValue = (
  measure: Measure,
  value: number | null,
  currency: string | null,
): string => {
  if (value === null) {
    return '–';
  }

  return measure === 'cost_per_run'
    ? amountIn(value, currency)
    : formatShare(value);
};

type ShareMeasure = Exclude<Measure, 'cost_per_run'>;

const SHARE_OF_RUNS: Record<
  ShareMeasure,
  (value: string, count: number) => string
> = {
  sent_back_rate: (value, count) =>
    t('stations.stationAlert.measureSentence.sentBackRate', { value, count }),
  accepted_rate: (value, count) =>
    t('stations.stationAlert.measureSentence.acceptedRate', { value, count }),
  merged_rate: (value, count) =>
    t('stations.stationAlert.measureSentence.mergedRate', { value, count }),
  failed_rate: (value, count) =>
    t('stations.stationAlert.measureSentence.failedRate', { value, count }),
  checks_failed_rate: (value, count) =>
    t('stations.stationAlert.measureSentence.checksFailedRate', {
      value,
      count,
    }),
};

const timedOutOf = (alert: StationAlertFiring): string | null => {
  if (alert.rule.measure !== 'failed_rate' || !(alert.timedOut > 0)) {
    return null;
  }

  return alert.rule.over === 1
    ? t('stations.stationAlert.lastRunTimedOut')
    : t('stations.stationAlert.timedOutCount', { count: alert.timedOut });
};

export const formatRule = (alert: StationAlertFiring): string =>
  alertPhrase(alert.rule, alert.currency);

export const thresholdLine = (alert: StationAlertFiring): number | null =>
  alert.rule.above ?? alert.rule.below ?? null;

const comparedWith = (alert: StationAlertFiring, said: string): string => {
  const shown = (value: number | null) =>
    formatMeasureValue(alert.rule.measure, value, alert.currency);
  const threshold = thresholdLine(alert);

  if (threshold !== null) {
    const level = shown(threshold);

    return alert.rule.below === null
      ? t('stations.stationAlert.aboveLevel', { said, level })
      : t('stations.stationAlert.belowLevel', { said, level });
  }
  if (alert.baseline === null) {
    return t('stations.stationAlert.withoutBaseline', { said });
  }

  const before = shown(alert.baseline);

  switch (alert.change?.direction ?? 'same') {
    case 'up':
      return t('stations.stationAlert.upFrom', { said, before });
    case 'down':
      return t('stations.stationAlert.downFrom', { said, before });
    case 'same':
      return t('stations.stationAlert.unchangedFrom', { said, before });
  }
};

export const formatFiring = (alert: StationAlertFiring): string => {
  const { measure, over } = alert.rule;
  const value = formatMeasureValue(measure, alert.value, alert.currency);
  const said =
    measure === 'cost_per_run'
      ? t('stations.stationAlert.measureSentence.costPerRun', {
          value,
          count: over,
        })
      : SHARE_OF_RUNS[measure](value, over);
  const timedOut = timedOutOf(alert);
  const compared = comparedWith(alert, said);

  return timedOut === null ? compared : `${compared} ${timedOut}`;
};

export const ALERT_LEVEL = t('stations.stationAlert.alertLevel');

export const BEFORE_LEVEL = t('stations.stationAlert.before');

export type AlertFact = readonly [label: string, value: string];

const runsCount = (count: number): string =>
  t('stations.stationAlert.runCount', { count });

const ruleOf = (alert: StationAlertFiring): string => {
  const { change, window } = alertRow(alert.rule, alert.currency);
  const text = t('stations.stationAlert.changeOverWindow', { change, window });

  return `${text.charAt(0).toUpperCase()}${text.slice(1)}`;
};

const valueOf = (alert: StationAlertFiring): string => {
  const { measure, over } = alert.rule;
  const value = formatMeasureValue(measure, alert.value, alert.currency);

  return measure === 'cost_per_run'
    ? t('stations.stationAlert.averageCostOverRuns', { value, count: over })
    : t('stations.stationAlert.shareOfRuns', { value, count: over });
};

export const formatResolved = (
  alert: StationAlertFiring,
  day: string,
): string => {
  const { fallsBy, below } = alert.rule;
  const over = fallsBy !== null || below !== null;
  const threshold = thresholdLine(alert);

  if (threshold === null) {
    return over
      ? t('stations.stationAlert.backOverAlert', { day })
      : t('stations.stationAlert.backUnderAlert', { day });
  }

  const level = formatMeasureValue(
    alert.rule.measure,
    threshold,
    alert.currency,
  );

  return over
    ? t('stations.stationAlert.backOverLevel', { level, day })
    : t('stations.stationAlert.backUnderLevel', { level, day });
};

export const alertFacts = (
  alert: StationAlertFiring,
  days: { fired: string; resolved: string | null },
): readonly AlertFact[] => {
  const { measure, over } = alert.rule;
  const facts: AlertFact[] = [
    [
      t('stations.stationAlert.state'),
      days.resolved === null
        ? t('stations.stationAlert.firingSince', { fired: days.fired })
        : formatResolved(alert, days.resolved),
    ],
    [alertMeasureLabel(measure), valueOf(alert)],
  ];

  if (measure === 'failed_rate' && alert.timedOut > 0) {
    facts.push([
      t('stations.stationAlert.timedOut'),
      runsCount(alert.timedOut),
    ]);
  }
  if (alert.baseline !== null) {
    facts.push([
      BEFORE_LEVEL,
      t('stations.stationAlert.valueOverRunsBefore', {
        value: formatMeasureValue(measure, alert.baseline, alert.currency),
        count: over,
      }),
    ]);
  }
  facts.push([t('stations.stationAlert.alert'), ruleOf(alert)]);

  return facts;
};

export const alertOnInsightsPath = (
  slug: string,
  teamId: string,
  alert: StationAlertFiring,
): string =>
  `${insightsPath(slug, teamId, {
    tab: 'stations',
    period: alert.insightsPeriod,
    filter: {},
    page: 1,
  })}#${stationAnchor(alert.stationId)}`;
