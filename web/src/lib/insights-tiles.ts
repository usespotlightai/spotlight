import { t } from '@/lib/i18n';

const GRIDS: Record<number, string> = {
  1: 'grid-cols-1',
  2: 'grid-cols-2',
  3: 'grid-cols-2 *:last:col-span-2 @xl/pane:grid-cols-3 @xl/pane:*:last:col-span-1',
  4: 'grid-cols-2 @4xl/pane:grid-cols-4',
  5: 'grid-cols-2 *:last:col-span-2 @xl/pane:grid-cols-6 @xl/pane:*:col-span-2 @xl/pane:*:nth-last-[-n+2]:col-span-3 @4xl/pane:grid-cols-5 @4xl/pane:*:col-span-1 @4xl/pane:*:nth-last-[-n+2]:col-span-1',
  6: 'grid-cols-2 @xl/pane:grid-cols-3 @4xl/pane:grid-cols-6',
  7: 'grid-cols-2 *:last:col-span-2 @xl/pane:grid-cols-4 @5xl/pane:grid-cols-7 @5xl/pane:*:last:col-span-1',
};

export const tileGridOf = (count: number): string =>
  GRIDS[count] ?? 'grid-cols-2 @xl/pane:grid-cols-3 @4xl/pane:grid-cols-4';

export type TileBones = {
  readonly label: string | null;
  readonly tooltip?: string;
  readonly wide?: boolean;
  readonly delta?: boolean;
  readonly detail?: boolean | string;
  readonly trend?: boolean;
};

export const TALLY_TILES: readonly TileBones[] = [
  { label: t('insights.insightsTiles.runs'), delta: true, trend: true },
  {
    label: t('insights.insightsTiles.failed'),
    delta: true,
    detail: true,
    trend: true,
  },
  {
    label: t('insights.insightsTiles.stationSuccess'),
    delta: true,
    detail: true,
  },
  { label: t('insights.insightsTiles.accepted'), delta: true },
  { label: t('insights.insightsTiles.sentBackByAPerson'), delta: true },
  { label: t('insights.insightsTiles.merged'), delta: true },
  { label: t('insights.insightsTiles.cost'), wide: true, delta: true },
  { label: t('insights.insightsTiles.medianRun'), delta: true, detail: true },
];
