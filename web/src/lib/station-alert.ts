import type { StationAlertFiringResponseDto } from '@/lib/api';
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

const lastRuns = (over: number): string =>
  over === 1 ? 'the last run' : `the last ${over} runs`;

const DID: Record<Exclude<Measure, 'cost_per_run'>, [string, string]> = {
  sent_back_rate: ['were sent back', 'was sent back'],
  accepted_rate: ['were accepted', 'was accepted'],
  merged_rate: ['were merged', 'was merged'],
  failed_rate: ['failed', 'failed'],
  checks_failed_rate: ['failed their checks', 'failed its checks'],
};

const MOVED_FROM: Record<
  NonNullable<StationAlertFiring['change']>['direction'],
  string
> = {
  up: 'up from',
  down: 'down from',
  same: 'the same as',
};

const timedOutOf = (alert: StationAlertFiring): string => {
  if (alert.rule.measure !== 'failed_rate' || !(alert.timedOut > 0)) {
    return '';
  }

  return alert.rule.over === 1
    ? ' It timed out.'
    : ` ${alert.timedOut} of them timed out.`;
};

export const formatRule = (alert: StationAlertFiring): string =>
  alertPhrase(alert.rule, alert.currency);

export const thresholdLine = (alert: StationAlertFiring): number | null =>
  alert.rule.above ?? alert.rule.below ?? null;

const comparedWith = (alert: StationAlertFiring): string => {
  const shown = (value: number | null) =>
    formatMeasureValue(alert.rule.measure, value, alert.currency);
  const level = thresholdLine(alert);

  if (level !== null) {
    return `, ${alert.rule.below === null ? 'above' : 'below'} the ${shown(level)} alert level`;
  }
  if (alert.baseline === null) {
    return '';
  }

  return `, ${MOVED_FROM[alert.change?.direction ?? 'same']} ${shown(alert.baseline)}`;
};

export const formatFiring = (alert: StationAlertFiring): string => {
  const { measure, over } = alert.rule;
  const value = formatMeasureValue(measure, alert.value, alert.currency);

  if (measure === 'cost_per_run') {
    const each = over === 1 ? '' : ' each on average';
    const runs = lastRuns(over);

    return `${runs.charAt(0).toUpperCase()}${runs.slice(1)} cost ${value}${each}${comparedWith(alert)}.`;
  }

  return `${value} of ${lastRuns(over)} ${DID[measure][over === 1 ? 1 : 0]}${comparedWith(alert)}.${timedOutOf(alert)}`;
};

export const ALERT_LEVEL = 'Alert level';

export const BEFORE_LEVEL = 'Before';

export type AlertFact = readonly [label: string, value: string];

const runsCount = (count: number): string =>
  count === 1 ? '1 run' : `${count} runs`;

const ruleOf = (alert: StationAlertFiring): string => {
  const { change, window } = alertRow(alert.rule, alert.currency);
  const text = `${change} ${window}`;

  return `${text.charAt(0).toUpperCase()}${text.slice(1)}`;
};

const valueOf = (alert: StationAlertFiring): string => {
  const { measure, over } = alert.rule;
  const value = formatMeasureValue(measure, alert.value, alert.currency);

  if (measure === 'cost_per_run') {
    return over === 1
      ? `${value} for the last run`
      : `${value} each on average over ${lastRuns(over)}`;
  }

  return `${value} of ${lastRuns(over)}`;
};

export const formatResolved = (
  alert: StationAlertFiring,
  day: string,
): string => {
  const { fallsBy, below } = alert.rule;
  const side = fallsBy !== null || below !== null ? 'over' : 'under';
  const level = thresholdLine(alert);
  const what =
    level === null
      ? 'the alert'
      : `the ${formatMeasureValue(alert.rule.measure, level, alert.currency)} alert level`;

  return `Back ${side} ${what} since ${day}`;
};

export const alertFacts = (
  alert: StationAlertFiring,
  days: { fired: string; resolved: string | null },
): readonly AlertFact[] => {
  const { measure, over } = alert.rule;
  const facts: AlertFact[] = [
    [
      'State',
      days.resolved === null
        ? `Firing since ${days.fired}`
        : formatResolved(alert, days.resolved),
    ],
    [alertMeasureLabel(measure), valueOf(alert)],
  ];

  if (measure === 'failed_rate' && alert.timedOut > 0) {
    facts.push(['Timed out', runsCount(alert.timedOut)]);
  }
  if (alert.baseline !== null) {
    facts.push([
      BEFORE_LEVEL,
      `${formatMeasureValue(measure, alert.baseline, alert.currency)} over the ${runsCount(over)} before`,
    ]);
  }
  facts.push(['Alert', ruleOf(alert)]);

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
