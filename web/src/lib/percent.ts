import { LANGUAGE } from '@/lib/i18n';

const PERCENT = new Intl.NumberFormat(LANGUAGE, {
  style: 'percent',
  maximumFractionDigits: 0,
});

const PERCENT_AGAINST = new Intl.NumberFormat(LANGUAGE, {
  style: 'percent',
  maximumFractionDigits: 3,
});

const HUNDRED = 100;
const MOST_DECIMALS = 3;

const hundredthsAt = (share: number, decimals: number): number =>
  Number((share * HUNDRED).toFixed(decimals));

// A share in hundredths with as many decimals as it takes to show on which side of its bar it is: 79.5 against a bar of 80, not 80. The control plane says its figures the same way (againstBar in skip-advice.ts).
export const hundredthsAgainst = (share: number, bar: number): number => {
  const shownBar = hundredthsAt(bar, MOST_DECIMALS);
  let decimals = 0;

  while (
    decimals < MOST_DECIMALS &&
    Math.sign(hundredthsAt(share, decimals) - shownBar) !==
      Math.sign(share - bar)
  ) {
    decimals += 1;
  }

  return hundredthsAt(share, decimals);
};

export const formatPercentAgainst = (share: number, bar: number): string =>
  PERCENT_AGAINST.format(hundredthsAgainst(share, bar) / HUNDRED);

export const formatPercent = (share: number | null): string =>
  share === null ? '–' : PERCENT.format(share);
