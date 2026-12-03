import { replayStageOf } from '@replays/infrastructure/persistence/drizzle/mappers/replay-stage.mapper';
import { InconsistentStateError } from '@shared-kernel/domain/exceptions/inconsistent-state.error';
import { describe, expect, it } from 'vitest';

const AT = new Date('2026-01-01T00:00:00Z');

const LATER = new Date('2026-01-01T01:00:00Z');

const queued = {
  state: 'queued',
  endedAt: null,
  stoppedAt: null,
  stoppedBecause: null,
} as const;

describe('replayStageOf', () => {
  it('loads a replay still dispatching with no end', () => {
    expect(replayStageOf(queued)).toEqual({ kind: 'queued' });
    expect(replayStageOf({ ...queued, state: 'running' })).toEqual({
      kind: 'running',
    });
  });

  it('loads an ended replay with when it ended and how it was stopped', () => {
    expect(
      replayStageOf({ ...queued, state: 'finished', endedAt: AT }),
    ).toEqual({ kind: 'finished', endedAt: AT, stop: null });
    expect(
      replayStageOf({
        state: 'finished',
        endedAt: AT,
        stoppedAt: LATER,
        stoppedBecause: 'insufficient-credits',
      }),
    ).toEqual({
      kind: 'finished',
      endedAt: AT,
      stop: { at: LATER, because: 'insufficient-credits' },
    });
    expect(
      replayStageOf({
        state: 'stopped',
        endedAt: AT,
        stoppedAt: AT,
        stoppedBecause: 'stale',
      }),
    ).toEqual({
      kind: 'stopped',
      endedAt: AT,
      stop: { at: AT, because: 'stale' },
    });
  });

  it('refuses a replay that ended while dispatching, ended without saying when, or was stopped without saying when or why', () => {
    const refuses = (stored: Parameters<typeof replayStageOf>[0]) =>
      expect(() => replayStageOf(stored)).toThrow(
        new InconsistentStateError(
          'replay',
          'breaks a rule of how a replay starts or ends',
        ),
      );

    refuses({ ...queued, endedAt: AT });
    refuses({ ...queued, state: 'finished' });
    refuses({ ...queued, stoppedAt: AT });
    refuses({ ...queued, state: 'running', endedAt: AT, stoppedAt: AT });
    refuses({ ...queued, state: 'stopped', stoppedAt: AT });
    refuses({ ...queued, state: 'stopped', endedAt: AT });
    refuses({ ...queued, state: 'finished', endedAt: AT, stoppedAt: AT });
    refuses({
      ...queued,
      state: 'stopped',
      endedAt: AT,
      stoppedBecause: 'insufficient-credits',
    });
  });
});
