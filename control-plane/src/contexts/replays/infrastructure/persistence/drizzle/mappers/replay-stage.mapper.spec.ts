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

  it('loads a replay stopped before Spotlight kept why it stops replays', () => {
    expect(
      replayStageOf({
        ...queued,
        state: 'stopped',
        endedAt: AT,
        stoppedAt: AT,
      }),
    ).toEqual({
      kind: 'stopped',
      endedAt: AT,
      stop: { at: AT, because: null },
    });
  });

  it('refuses a replay that ended while dispatching, ended without saying when, or was stopped without saying when', () => {
    const refuses = (
      stored: Parameters<typeof replayStageOf>[0],
      problem: string,
    ) =>
      expect(() => replayStageOf(stored)).toThrow(
        new InconsistentStateError('replay', problem),
      );

    refuses({ ...queued, endedAt: AT }, 'ended while it is queued');
    refuses(
      { ...queued, state: 'running', stoppedAt: AT },
      'was stopped while it is running',
    );
    refuses(
      { ...queued, state: 'finished' },
      'is finished without saying when it ended',
    );
    refuses(
      { ...queued, state: 'stopped', stoppedAt: AT },
      'is stopped without saying when it ended',
    );
    refuses(
      { ...queued, state: 'stopped', endedAt: AT },
      'is stopped without saying when it was stopped',
    );
    refuses(
      {
        ...queued,
        state: 'stopped',
        endedAt: AT,
        stoppedBecause: 'insufficient-credits',
      },
      'says why it was stopped but not when',
    );
  });
});
