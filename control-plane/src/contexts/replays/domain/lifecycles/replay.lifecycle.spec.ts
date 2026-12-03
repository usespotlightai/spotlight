import {
  DISPATCHING_REPLAY_STATES,
  REPLAY_LIFECYCLE,
} from '@replays/domain/lifecycles/replay.lifecycle';
import { describe, expect, it } from 'vitest';

describe('REPLAY_LIFECYCLE', () => {
  it('dispatches runs only while queued or running', () => {
    expect(DISPATCHING_REPLAY_STATES).toEqual(['queued', 'running']);
    expect(REPLAY_LIFECYCLE.terminal).toEqual([
      'finished',
      'stopped',
      'ceiling-reached',
    ]);
  });
});
