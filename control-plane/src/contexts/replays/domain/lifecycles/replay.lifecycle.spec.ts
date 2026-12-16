import {
  DISPATCHING_REPLAY_STATES,
  REPLAY_LIFECYCLE,
} from '@replays/domain/lifecycles/replay.lifecycle';
import { describe, expect, it } from 'vitest';

describe('REPLAY_LIFECYCLE', () => {
  it('dispatches runs only while queued or running', () => {
    expect(DISPATCHING_REPLAY_STATES).toEqual(['queued', 'running']);
    // A calibration that ended at its ceiling before pausing existed may still resume.
    expect(REPLAY_LIFECYCLE.terminal).toEqual(['finished', 'stopped']);
  });

  it('pauses a replay at its ceiling and resumes it, and resumes a calibration that ended there before pausing existed', () => {
    expect(REPLAY_LIFECYCLE.can('pause', 'running')).toBe(true);
    expect(REPLAY_LIFECYCLE.can('reserve', 'paused')).toBe(false);
    expect(REPLAY_LIFECYCLE.can('resume', 'paused')).toBe(true);
    expect(REPLAY_LIFECYCLE.can('resume', 'ceiling-reached')).toBe(true);
    expect(REPLAY_LIFECYCLE.can('resume', 'stopped')).toBe(false);
    expect(REPLAY_LIFECYCLE.can('stop', 'paused')).toBe(true);
  });
});
