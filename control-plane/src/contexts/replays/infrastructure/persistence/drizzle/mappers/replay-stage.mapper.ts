import type { ReplayStage } from '@replays/domain/aggregates/replay.aggregate';
import type { ReplayState } from '@replays/domain/value-objects/replay-state';
import type { ReplayStopCause } from '@replays/domain/value-objects/replay-stop-cause';
import { InconsistentStateError } from '@shared-kernel/domain/exceptions/inconsistent-state.error';

interface StoredReplayStage {
  readonly state: ReplayState;
  readonly endedAt: Date | null;
  readonly pausedAt: Date | null;
  readonly stoppedAt: Date | null;
  readonly stoppedBecause: ReplayStopCause | null;
}

const inconsistent = (problem: string): InconsistentStateError =>
  new InconsistentStateError('replay', problem);

export const replayStageOf = (stored: StoredReplayStage): ReplayStage => {
  const { state, endedAt, pausedAt, stoppedAt, stoppedBecause } = stored;

  if (stoppedAt === null && stoppedBecause !== null) {
    throw inconsistent('says why it was stopped but not when');
  }
  if (pausedAt !== null && state !== 'paused') {
    throw inconsistent(`says when it paused while it is ${state}`);
  }

  const stop =
    stoppedAt === null ? null : { at: stoppedAt, because: stoppedBecause };

  switch (state) {
    case 'queued':
    case 'running':
      if (endedAt !== null) {
        throw inconsistent(`ended while it is ${state}`);
      }
      if (stop !== null) {
        throw inconsistent(`was stopped while it is ${state}`);
      }

      return { kind: state };
    case 'stopped':
      if (endedAt === null) {
        throw inconsistent('is stopped without saying when it ended');
      }
      if (stop === null) {
        throw inconsistent('is stopped without saying when it was stopped');
      }

      return { kind: state, endedAt, stop };
    case 'paused':
      if (pausedAt === null) {
        throw inconsistent('is paused without saying since when');
      }
      if (endedAt !== null || stop !== null) {
        throw inconsistent('ended or was stopped while it is paused');
      }

      return { kind: state, pausedAt };
    case 'finished':
    case 'ceiling-reached':
      if (endedAt === null) {
        throw inconsistent(`is ${state} without saying when it ended`);
      }

      return { kind: state, endedAt, stop };
  }
};
