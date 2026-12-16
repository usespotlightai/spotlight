import type { Money } from '@replays/domain/value-objects/money.vo';

// A replayed run may cost more than the live config's run it is priced by: half as much again.
export const RUN_HEADROOM = { parts: 3, of: 2 } as const;

// What these runs cost with that headroom, each priced by a run of the live config, rounded up.
export const withRunHeadroom = (perRun: Money, runs: number): Money =>
  perRun.scaledUp(RUN_HEADROOM.parts * runs, RUN_HEADROOM.of);

// How the live config's runs were priced: their mean, and the dearest of them but the top tenth.
export interface RunPriceSpread {
  readonly perRun: Money;
  readonly p90: Money;
}

/**
 * What these runs cost as every sized ceiling plans them: each at the dearest
 * run but the top tenth, or at the mean with headroom where that is dearer, so
 * neither a cheap mean nor a narrow spread plans them short (R11-P1-83).
 */
export const plannedRunsCost = (price: RunPriceSpread, runs: number): Money => {
  const headroom = withRunHeadroom(price.perRun, runs);
  const spread = price.p90.scaledUp(runs, 1);

  return spread.sameCurrencyAs(headroom) && headroom.isWithin(spread)
    ? spread
    : headroom;
};
