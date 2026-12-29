import {
  calibrationOutcomeOf,
  calibrationRetryOf,
  calibrationStopOf,
  outpricedPlanOf,
} from '@replays/domain/services/calibration-stop';
import { Money } from '@replays/domain/value-objects/money.vo';
import { SearchId } from '@replays/domain/value-objects/search-id.vo';
import { describe, expect, it } from 'vitest';

const usd = (amount: number) => Money.of(amount, 'USD');

const NOW = new Date('2027-01-09T17:38:00Z');

// r11-a Code Review (R11-P3-16): 60 runs planned at $0.076 within an $11 ceiling, $6.43 of it for judging; its runs cost $0.22.
const calibration = (costs: readonly number[], runs = 60) => ({
  calibration: true,
  searchId: null as SearchId | null,
  plannedRate: usd(0.076),
  runsPart: usd(4.57),
  ceiling: Money.ceiling(11, 'USD'),
  current: 'running' as const,
  stoppedBecause: null,
  entries: [
    ...costs.map((each) => ({ totalCost: usd(each) })),
    ...Array.from({ length: runs - costs.length }, () => ({
      totalCost: null,
    })),
  ],
});

const tenAt = (cost: number) => Array.from({ length: 10 }, () => cost);

describe('a calibration whose runs cost well above its plan (R11-P3-16)', () => {
  it('stops after ten priced runs that cost more than half again its plan’s price, when its calibration no longer fits what its runs may spend', () => {
    // Its 60 runs at $0.22 with room for dearer runs cost $19.80, past the $4.57 its runs may spend.
    expect(outpricedPlanOf(calibration(tenAt(0.22)))?.perRun).toEqual(
      usd(0.22),
    );
    expect(outpricedPlanOf(calibration(tenAt(0.22).slice(1)))).toBeNull();
    expect(outpricedPlanOf(calibration(tenAt(0.11)))).toBeNull();
    // Twelve runs at $0.22 with room for dearer runs cost $3.96, within the $4.57 its runs may spend.
    expect(outpricedPlanOf(calibration(tenAt(0.22), 12))).toBeNull();
    // Every run it plans counts, not only the fewest tasks a reading needs (R11-P1-83): at $0.15, ten tasks twice fit the $4.57, its 60 runs do not.
    expect(
      outpricedPlanOf({
        ...calibration(tenAt(0.15)),
        plannedRate: usd(0.09),
      })?.perRun,
    ).toEqual(usd(0.15));
  });

  it('leaves a search’s seed, a replay that calibrates nothing, and one started on no plan to their ceilings', () => {
    const outpriced = calibration(tenAt(0.22));

    expect(
      outpricedPlanOf({ ...outpriced, searchId: SearchId.of('search_1') }),
    ).toBeNull();
    expect(outpricedPlanOf({ ...outpriced, calibration: false })).toBeNull();
    expect(outpricedPlanOf({ ...outpriced, plannedRate: null })).toBeNull();
    expect(outpricedPlanOf({ ...outpriced, plannedRate: usd(0) })).toBeNull();
  });

  it('tells a stop for its price from one at its ceiling', () => {
    expect(
      calibrationStopOf({
        ...calibration(tenAt(0.22)),
        current: 'stopped',
        stoppedBecause: 'mispriced',
      }),
    ).toEqual({ kind: 'mispriced', measured: usd(0.22), planned: usd(0.076) });
    expect(
      calibrationStopOf({
        ...calibration(tenAt(0.22)),
        current: 'ceiling-reached',
      }),
    ).toEqual({ kind: 'ceiling', ceiling: Money.ceiling(11, 'USD') });
    expect(
      calibrationStopOf({ ...calibration([]), current: 'finished' }),
    ).toBeNull();
  });

  it('says it read the station only when a reading of enough tasks was measured since it ended', () => {
    const stop = {
      kind: 'ceiling',
      ceiling: Money.ceiling(11, 'USD'),
    } as const;

    expect(calibrationOutcomeOf(stop, NOW, null)).toBe('ceiling');
    expect(
      calibrationOutcomeOf(stop, NOW, {
        measuredAt: new Date(NOW.getTime() - 60_000),
      }),
    ).toBe('ceiling');
    expect(calibrationOutcomeOf(stop, NOW, { measuredAt: NOW })).toBe('read');
    expect(calibrationOutcomeOf(null, NOW, null, 'judge-changed')).toBe(
      'judge-changed',
    );
    expect(calibrationOutcomeOf(null, NOW, null)).toBe('unread');
  });

  it('says the judge changed, also when the readings of the judge before are enough', () => {
    expect(
      calibrationOutcomeOf(null, NOW, { measuredAt: NOW }, 'judge-changed'),
    ).toBe('judge-changed');
  });

  it('offers a retry only under a ceiling that pays for what calibrating needs', () => {
    const stop = {
      kind: 'ceiling',
      ceiling: Money.ceiling(11, 'USD'),
    } as const;

    expect(
      calibrationRetryOf(
        stop,
        Money.ceiling(5, 'USD'),
        Money.ceiling(11, 'USD'),
      ).retryCeiling,
    ).toEqual(Money.ceiling(11, 'USD'));
    expect(
      calibrationRetryOf(
        stop,
        Money.ceiling(18, 'USD'),
        Money.ceiling(11, 'USD'),
      ).retryCeiling,
    ).toBeNull();
  });
});
