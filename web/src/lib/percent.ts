const PERCENT = new Intl.NumberFormat('en', {
  style: 'percent',
  maximumFractionDigits: 0,
});

export const formatPercent = (share: number | null): string =>
  share === null ? '–' : PERCENT.format(share);
