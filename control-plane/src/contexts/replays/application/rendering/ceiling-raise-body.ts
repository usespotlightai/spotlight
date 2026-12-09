import type { CeilingRaise } from '@replays/domain/value-objects/ceiling-raise.vo';

const amountOf = (raise: CeilingRaise, of: 'from' | 'to'): string =>
  `${raise[of].amount} ${raise[of].currency}`;

const placeOf = (
  raise: CeilingRaise,
  lineKey: string,
  stationKey: string,
): string =>
  raise.onStation
    ? `the ${stationKey} station’s search ceiling`
    : `the ${lineKey} line’s ${raise.ceiling} ceiling`;

// The pull request that raises a written ceiling to what a refused start needs.
export const CeilingRaiseBody = {
  titleOf(raise: CeilingRaise, lineKey: string, stationKey: string): string {
    return `Raise ${placeOf(raise, lineKey, stationKey)} to ${amountOf(raise, 'to')}`;
  },

  of(raise: CeilingRaise, lineKey: string, stationKey: string): string {
    return `Spotlight refused to start at the ${stationKey} station: ${placeOf(raise, lineKey, stationKey)}, ${amountOf(raise, 'from')}, is below the ${amountOf(raise, 'to')} its plan prices. Merge to raise it.\n\n🤖 Proposed by Spotlight.`;
  },
};
