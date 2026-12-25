import type { InsightsTracesResponseDto } from '@/lib/api';
import { t } from '@/lib/i18n';

type RangeId = InsightsTracesResponseDto['range'];

export interface Range {
  readonly id: RangeId;
  readonly short: string;
  readonly label: string;
  // The range as a sentence names it.
  readonly span: string;
}

export const RANGES: readonly Range[] = [
  {
    id: '30m',
    short: t('insights.duration.minutes', { minutes: 30 }),
    label: t('insights.range.past30Min'),
    span: t('insights.range.spanOf30Min'),
  },
  {
    id: '1h',
    short: t('insights.duration.hours', { hours: 1 }),
    label: t('insights.range.past1Hour'),
    span: t('insights.range.spanOf1Hour'),
  },
  {
    id: '6h',
    short: t('insights.duration.hours', { hours: 6 }),
    label: t('insights.range.past6Hours'),
    span: t('insights.range.spanOf6Hours'),
  },
  {
    id: '1d',
    short: t('insights.duration.days', { days: 1 }),
    label: t('insights.range.past1Day'),
    span: t('insights.range.spanOf1Day'),
  },
  {
    id: '3d',
    short: t('insights.duration.days', { days: 3 }),
    label: t('insights.range.past3Days'),
    span: t('insights.range.spanOf3Days'),
  },
  {
    id: '7d',
    short: t('insights.duration.days', { days: 7 }),
    label: t('insights.range.past7Days'),
    span: t('insights.range.spanOf7Days'),
  },
  {
    id: '14d',
    short: t('insights.duration.days', { days: 14 }),
    label: t('insights.range.past14Days'),
    span: t('insights.range.spanOf14Days'),
  },
  {
    id: '30d',
    short: t('insights.duration.days', { days: 30 }),
    label: t('insights.range.past30Days'),
    span: t('insights.range.spanOf30Days'),
  },
  {
    id: '90d',
    short: t('insights.duration.days', { days: 90 }),
    label: t('insights.range.past90Days'),
    span: t('insights.range.spanOf90Days'),
  },
];

export const DEFAULT_RANGE: RangeId = '30d';

export const rangeOf = (id: string): Range =>
  RANGES.find((each) => each.id === id) ??
  RANGES.find((each) => each.id === DEFAULT_RANGE) ??
  RANGES[0];
