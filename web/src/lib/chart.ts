import { LANGUAGE } from '@/lib/i18n';

export const AXIS_TITLE = { fill: 'var(--chart-axis)', fontSize: 12 } as const;

export const costTick = (cost: number, currency: string): string =>
  cost.toLocaleString(LANGUAGE, {
    style: 'currency',
    currency,
    minimumFractionDigits: Number.isInteger(cost) ? 0 : 2,
    maximumFractionDigits: 2,
  });
