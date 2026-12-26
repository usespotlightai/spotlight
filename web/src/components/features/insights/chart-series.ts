import { t } from '@/lib/i18n';
import type { Rounds } from '@/lib/insights-shipping';

export const WAIT_SERIES = [
  {
    key: 'queued',
    label: t('insights.chartSeries.wait.queued'),
    fill: 'var(--chart-1)',
  },
  {
    key: 'running',
    label: t('insights.chartSeries.wait.running'),
    fill: 'var(--chart-3)',
  },
  {
    key: 'inbox',
    label: t('insights.chartSeries.wait.inbox'),
    fill: 'color-mix(in oklab, var(--chart-primary) 70%, var(--chart-ramp-floor))',
  },
] as const;

export const AUTHOR_SERIES = [
  {
    key: 'spotlight',
    label: t('insights.chartSeries.spotlight'),
    color: 'var(--chart-primary)',
  },
  {
    key: 'people',
    label: t('insights.chartSeries.people'),
    color: 'var(--chart-2)',
  },
] as const;

export const SPOTLIGHT_SHARE_SERIES = [
  {
    key: 'authored',
    label: t('insights.chartSeries.share.authored'),
    fill: 'var(--chart-primary)',
  },
  {
    key: 'reviewed',
    label: t('insights.chartSeries.share.reviewed'),
    fill: 'var(--chart-4)',
  },
  {
    key: 'people',
    label: t('insights.chartSeries.share.people'),
    fill: 'var(--chart-1)',
  },
  {
    key: 'bots',
    label: t('insights.chartSeries.share.bots'),
    fill: 'var(--chart-2)',
  },
] as const;

const shade = (share: number): string =>
  `color-mix(in oklab, var(--chart-primary) ${share}%, var(--chart-ramp-floor))`;

export const ROUND_FILLS: Record<Rounds, string> = {
  '0': shade(40),
  '1': shade(60),
  '2': shade(80),
  '3+': shade(100),
};

const SLICE_FILLS = [
  'var(--chart-primary)',
  'var(--chart-4)',
  'var(--chart-5)',
  'var(--chart-3)',
] as const;

export const sliceFill = (at: number): string =>
  SLICE_FILLS[at] ?? 'var(--chart-1)';
