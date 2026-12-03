import { ExitCode } from '@runs/domain/value-objects/exit-code.vo';
import { HandoverReport } from '@runs/domain/value-objects/handover-report.vo';
import { RunOutcome } from '@runs/domain/value-objects/run-outcome.vo';
import {
  isActive,
  isStopping,
  isWorking,
  NOTHING_SO_FAR,
  progressOf,
  resumable,
  type RunSoFar,
  type RunStage,
} from '@runs/domain/value-objects/run-state';
import {
  type KeptTurn,
  type PendingTurn,
  RunTurn,
} from '@runs/domain/value-objects/run-turn.vo';
import { RunnerId } from '@shared-kernel/domain/value-objects/runner-id.vo';
import { describe, expect, it } from 'vitest';

const NOW = new Date('2026-12-03T09:00:00.000Z');
const RUNNER = RunnerId.of('runner_1');
const CLEAN = RunOutcome.of({ exitCode: ExitCode.clean(), failed: false });
const STOP = { stopRequestedAt: NOW };
const pendingTurn = RunTurn.pending(HandoverReport.of({}), RUNNER, NOW);

const queued: RunStage = { kind: 'queued', reservation: null };

const claimed = (asked: Partial<RunSoFar> = {}): RunStage => ({
  kind: 'claimed',
  by: RUNNER,
  leaseExpiresAt: NOW,
  ...NOTHING_SO_FAR,
  ...asked,
});

const suspended = (
  turn: PendingTurn | KeptTurn,
  asked: Partial<RunSoFar> = {},
): RunStage => {
  const held = { outcome: CLEAN, started: null };

  return turn.state === 'pending'
    ? {
        kind: 'suspended',
        ...held,
        turn,
        stopRequestedAt: asked.stopRequestedAt ?? null,
      }
    : { kind: 'suspended', ...held, turn, stopRequestedAt: null };
};

const ended = (
  kind: 'completed' | 'failed' | 'cancelled',
  asked: Partial<RunSoFar> = {},
): RunStage => ({
  kind,
  outcome: CLEAN,
  endedAt: NOW,
  by: RUNNER,
  ...NOTHING_SO_FAR,
  ...asked,
});

describe('isStopping', () => {
  it('stops a run that was asked to stop and still runs', () => {
    expect(isStopping(claimed(STOP))).toBe(true);
    expect(isStopping(suspended(pendingTurn, STOP))).toBe(true);
  });

  it('does not stop a run nobody asked to stop', () => {
    expect(isStopping(claimed())).toBe(false);
    expect(isStopping(queued)).toBe(false);
  });

  it('does not stop a run that has ended', () => {
    expect(isStopping(ended('cancelled', STOP))).toBe(false);
    expect(isStopping(ended('failed', STOP))).toBe(false);
  });
});

describe('a suspended stage', () => {
  it('carries a stop request only while its turn is pending', () => {
    const stopped: RunStage = {
      kind: 'suspended',
      outcome: CLEAN,
      started: null,
      // @ts-expect-error a kept turn never carries a stop request
      turn: pendingTurn.kept(),
      stopRequestedAt: NOW,
    };

    expect(stopped.kind).toBe('suspended');
  });
});

describe('resumable', () => {
  it('takes up a suspended run whose turn its requester kept', () => {
    expect(resumable(suspended(pendingTurn.kept()))).toBe(true);
  });

  it('does not take up a turn its requester still decides on', () => {
    expect(resumable(suspended(pendingTurn))).toBe(false);
  });

  it('does not take up a run that is not suspended', () => {
    expect(resumable(claimed())).toBe(false);
    expect(resumable(ended('completed'))).toBe(false);
  });
});

describe('progressOf', () => {
  it('is in progress while claimed or while its requester decides on its turn', () => {
    expect(progressOf(queued)).toBe('queued');
    expect(progressOf(claimed())).toBe('in-progress');
    expect(progressOf(suspended(pendingTurn))).toBe('in-progress');
    expect(progressOf(suspended(pendingTurn.kept()))).toBeNull();
    expect(progressOf(ended('completed'))).toBeNull();
  });

  it('is stopping once a person asked an open run to stop', () => {
    expect(progressOf(claimed(STOP))).toBe('stopping');
  });
});

describe('isActive', () => {
  it('is active while queued or leased by a runner, a stopping one too', () => {
    expect(isActive('queued')).toBe(true);
    expect(isActive('claimed')).toBe(true);
  });

  it('is not active while suspended or ended', () => {
    expect(isActive('suspended')).toBe(false);
    expect(isActive('completed')).toBe(false);
  });
});

describe('isWorking', () => {
  it('works while queued or leased by a runner', () => {
    expect(isWorking(queued)).toBe(true);
    expect(isWorking(claimed())).toBe(true);
  });

  it('does not work while suspended, stopping or ended', () => {
    expect(isWorking(suspended(pendingTurn.kept()))).toBe(false);
    expect(isWorking(claimed(STOP))).toBe(false);
    expect(isWorking(ended('completed'))).toBe(false);
  });
});
