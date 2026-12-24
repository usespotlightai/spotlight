import {
  type ReplaysReactions,
  replaysSubscribers,
} from '@replays/presentation/events/replays.subscribers';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { describe, expect, it } from 'vitest';

describe('replaysSubscribers', () => {
  it('commits the stop of each superseded replay on its own, outside the delivery transaction', () => {
    const stopping = replaysSubscribers(partial<ReplaysReactions>({})).find(
      (each) => each.name === 'replays.stop-superseded-checks',
    );

    expect(stopping?.callsOut).toBe(true);
  });

  it('looks at the paused calibrations once a search ended', () => {
    expect(
      replaysSubscribers(partial<ReplaysReactions>({})).find(
        (each) =>
          each.name === 'replays.resume-paused-calibrations-of-ended-search',
      )?.callsOut,
    ).toBe(true);
  });
});
