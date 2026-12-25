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

  it('starts each check’s replay held for the team’s judge on its own, never one check while it holds another', () => {
    const starting = replaysSubscribers(partial<ReplaysReactions>({})).find(
      (each) =>
        each.name === 'replays.start-check-replays-held-for-the-team-judge',
    );

    expect(starting?.callsOut).toBe(true);
  });
});
