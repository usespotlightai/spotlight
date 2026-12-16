import type { CeilingRaise } from '@replays/domain/value-objects/ceiling-raise.vo';
import type { Money } from '@replays/domain/value-objects/money.vo';

const amountOf = (amount: Money): string =>
  `${amount.amount} ${amount.currency}`;

const placeOf = (
  raise: CeilingRaise,
  lineKey: string,
  stationKey: string,
): string => {
  if (raise.ceiling === 'search_month') {
    return `the ${lineKey} line’s monthly_ceiling`;
  }

  return raise.onStation
    ? `the ${stationKey} station’s search ceiling`
    : `the ${lineKey} line’s ${raise.ceiling} ceiling`;
};

// Why it is raised: a refused start's plan, or a calibration paused on the line's month.
const becauseOf = (
  raise: CeilingRaise,
  lineKey: string,
  stationKey: string,
): string => {
  const place = placeOf(raise, lineKey, stationKey);

  if (raise.ceiling === 'search_month') {
    const now = raise.from
      ? `${place}, ${amountOf(raise.from)},`
      : `${place}, which Spotlight sizes,`;

    return `A calibration at the ${stationKey} station paused: ${now} holds less than the ${amountOf(raise.to)} its judging needs this month.`;
  }

  const from = raise.from ? `, ${amountOf(raise.from)},` : '';

  return `Spotlight refused to start at the ${stationKey} station: ${place}${from} is below the ${amountOf(raise.to)} its plan prices.`;
};

// The pull request that raises a written ceiling to what a refused start needs.
export const CeilingRaiseBody = {
  titleOf(raise: CeilingRaise, lineKey: string, stationKey: string): string {
    return `${raise.from ? 'Raise' : 'Write'} ${placeOf(raise, lineKey, stationKey)} to ${amountOf(raise.to)}`;
  },

  of(raise: CeilingRaise, lineKey: string, stationKey: string): string {
    return `${becauseOf(raise, lineKey, stationKey)} Merge to ${raise.from ? 'raise' : 'write'} it.\n\n🤖 Proposed by Spotlight.`;
  },
};
