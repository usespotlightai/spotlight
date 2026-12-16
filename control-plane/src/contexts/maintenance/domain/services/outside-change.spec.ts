import {
  firstRunOn,
  OUTSIDE_CHANGE_DEFERS_FOR_MS,
  outsideChangeDefersUntil,
} from '@maintenance/domain/services/outside-change';
import { describe, expect, it } from 'vitest';

const HOUR_MS = 60 * 60 * 1000;
const NOW = new Date('2027-01-14T10:00:00.000Z');
const at = (hours: number) => new Date(NOW.getTime() + hours * HOUR_MS);

describe('how long a pattern’s search waits on an outside change (R11-P2-82)', () => {
  it('waits a week from when the change went live, and a day at least from when Spotlight saw it', () => {
    expect(outsideChangeDefersUntil(NOW, at(1))).toEqual(
      new Date(NOW.getTime() + OUTSIDE_CHANGE_DEFERS_FOR_MS),
    );
    expect(outsideChangeDefersUntil(at(-30 * 24), NOW)).toEqual(at(24));
  });
});

describe('when the station took a run config no pull request dates (R11-P2-82)', () => {
  const run = (hours: number, agentFingerprint: string | null) => ({
    beganAt: at(hours),
    agentFingerprint,
  });

  it('is the first of the newest runs on it that no run on another followed', () => {
    expect(
      firstRunOn(
        [run(5, 'new'), run(3, 'new'), run(2, 'old'), run(1, 'new')],
        'new',
      ),
    ).toEqual(at(3));
    expect(firstRunOn([run(5, 'old'), run(3, 'new')], 'new')).toBeNull();
    expect(firstRunOn([], 'new')).toBeNull();
  });
});
