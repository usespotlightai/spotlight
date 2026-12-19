import {
  ordering,
  steps,
  walk,
} from '@runs/domain/aggregates/run-walks.fake-spec';
import { Run } from '@runs/domain/aggregates/run.aggregate';
import { ExitCode } from '@runs/domain/value-objects/exit-code.vo';
import { HandoverReport } from '@runs/domain/value-objects/handover-report.vo';
import { RunOutcome } from '@runs/domain/value-objects/run-outcome.vo';
import {
  type KeptTurn,
  type PendingTurn,
  RunTurn,
} from '@runs/domain/value-objects/run-turn.vo';
import {
  stageFrom,
  type StageRow,
  stageRowOf,
} from '@runs/infrastructure/persistence/drizzle/run-row.persistence';
import { InconsistentStateError } from '@shared-kernel/domain/exceptions/inconsistent-state.error';
import { PoolId } from '@shared-kernel/domain/value-objects/pool-id.vo';
import { RunnerId } from '@shared-kernel/domain/value-objects/runner-id.vo';
import { RunnerImage } from '@shared-kernel/domain/value-objects/runner-image.vo';
import { RunnerReservation } from '@shared-kernel/domain/value-objects/runner-reservation.vo';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

const NOW = new Date('2026-12-03T09:00:00.000Z');
const RUNNER = RunnerId.of('runner_1');
const IMAGE = RunnerImage.of(`ghcr.io/acme/widgets@sha256:${'e'.repeat(64)}`);
const CLEAN = RunOutcome.of({ exitCode: ExitCode.clean(), failed: false });
const TURN = RunTurn.pending(HandoverReport.of({}), RUNNER, NOW);
const RESERVATION = RunnerReservation.of(RUNNER, PoolId.of('pool_1'), NOW);

interface Held {
  readonly outcome?: RunOutcome;
  readonly turn?: PendingTurn | KeptTurn;
  readonly reservation?: RunnerReservation;
}

const columnsOf = (held: Held): Partial<StageRow> => {
  const { outcome, turn, reservation } = held;
  const ended = outcome
    ? stageRowOf({
        kind: 'completed',
        outcome,
        endedAt: NOW,
        by: null,
        started: null,
        stopRequestedAt: null,
      })
    : null;
  const waiting = { kind: 'suspended', outcome: CLEAN, started: null } as const;
  const suspended = turn
    ? stageRowOf(
        turn.state === 'pending'
          ? { ...waiting, turn, stopRequestedAt: null }
          : { ...waiting, turn, stopRequestedAt: null },
      )
    : null;
  const queued = reservation
    ? stageRowOf({ kind: 'queued', reservation })
    : null;

  return {
    ...(ended && {
      exitCode: ended.exitCode,
      detail: ended.detail,
      failure: ended.failure,
      failureAttempts: ended.failureAttempts,
      stopped: ended.stopped,
    }),
    ...(suspended && {
      turn: suspended.turn,
      turnReport: suspended.turnReport,
      suspendedAt: suspended.suspendedAt,
    }),
    ...(queued && {
      reservedFor: queued.reservedFor,
      reservedPool: queued.reservedPool,
      reservedUntil: queued.reservedUntil,
    }),
  };
};

const read = (part: Partial<StageRow>, held: Held = {}) =>
  stageFrom({
    ...stageRowOf({ kind: 'queued', reservation: null }),
    id: 'run_1',
    ...columnsOf(held),
    ...part,
  });

describe('the stage of a stored run', () => {
  it('reads each stage with only its own data', () => {
    expect(read({}, { reservation: RESERVATION })).toEqual({
      kind: 'queued',
      reservation: RESERVATION,
    });
    expect(
      read({ state: 'claimed', claimedBy: 'runner_1', leaseExpiresAt: NOW }),
    ).toMatchObject({ kind: 'claimed', by: RUNNER, leaseExpiresAt: NOW });
    expect(
      read({ state: 'suspended' }, { outcome: CLEAN, turn: TURN }),
    ).toMatchObject({ kind: 'suspended', outcome: CLEAN, turn: TURN });
    expect(
      read(
        { state: 'completed', claimedBy: 'runner_1', endedAt: NOW },
        { outcome: CLEAN },
      ),
    ).toMatchObject({ kind: 'completed', by: RUNNER, endedAt: NOW });
  });

  it('never reads a lease without a claim, or a claim without a lease', () => {
    expect(() => read({ state: 'claimed', leaseExpiresAt: NOW })).toThrow(
      'is claimed by nobody',
    );
    expect(() => read({ state: 'claimed', claimedBy: 'runner_1' })).toThrow(
      'is claimed with no lease',
    );
    expect(() => read({ claimedBy: 'runner_1' })).toThrow(
      'is queued yet still leased by a runner',
    );
    expect(() =>
      read(
        { state: 'suspended', claimedBy: 'runner_1' },
        { outcome: CLEAN, turn: TURN },
      ),
    ).toThrow('is suspended yet still leased by a runner');
    expect(() =>
      read(
        { state: 'completed', leaseExpiresAt: NOW, endedAt: NOW },
        { outcome: CLEAN },
      ),
    ).toThrow(InconsistentStateError);
  });

  it('holds a turn only while it is suspended, and always then', () => {
    expect(() => read({ state: 'suspended' }, { outcome: CLEAN })).toThrow(
      'holds a turn only while it is suspended',
    );
    expect(() =>
      read(
        { state: 'claimed', claimedBy: 'runner_1', leaseExpiresAt: NOW },
        { turn: TURN.kept() },
      ),
    ).toThrow('holds a turn only while it is suspended');
  });

  it('never reads a kept turn that a person asked to stop', () => {
    expect(
      read(
        { state: 'suspended', stopRequestedAt: NOW },
        { outcome: CLEAN, turn: TURN },
      ),
    ).toMatchObject({ turn: TURN, stopRequestedAt: NOW });
    expect(() =>
      read(
        { state: 'suspended', stopRequestedAt: NOW },
        { outcome: CLEAN, turn: TURN.kept() },
      ),
    ).toThrow('keeps its turn though a person asked it to stop');
  });

  it('has an outcome and an end time exactly when it has ended or waits on its turn', () => {
    expect(() => read({ state: 'failed', endedAt: NOW })).toThrow(
      'is failed without an outcome that ends it so',
    );
    expect(() => read({ state: 'completed' }, { outcome: CLEAN })).toThrow(
      'has an end time exactly when it has ended',
    );
    expect(() => read({ endedAt: NOW })).toThrow(
      'has an end time exactly when it has ended',
    );
    expect(() => read({}, { outcome: CLEAN })).toThrow(
      'is queued yet has an outcome',
    );
    expect(() => read({ state: 'suspended' }, { turn: TURN })).toThrow(
      'is suspended without a hand-over its requester takes',
    );
  });

  it('is reserved for a runner only while queued, before it starts or is asked to stop', () => {
    expect(() =>
      read(
        { state: 'claimed', claimedBy: 'runner_1', leaseExpiresAt: NOW },
        { reservation: RESERVATION },
      ),
    ).toThrow('is claimed yet still reserved for a runner');
    expect(() => read({ ranIn: IMAGE.value, startedAt: NOW })).toThrow(
      'is queued yet has started',
    );
    expect(() => read({ stopRequestedAt: NOW })).toThrow(
      'is queued yet a person asked it to stop',
    );
  });

  it('ran in an image exactly when it has a start time', () => {
    const claimed = {
      state: 'claimed' as const,
      claimedBy: 'runner_1',
      leaseExpiresAt: NOW,
    };

    expect(
      read({ ...claimed, ranIn: IMAGE.value, startedAt: NOW }),
    ).toMatchObject({ started: { ranIn: IMAGE, at: NOW } });
    expect(() => read({ ...claimed, ranIn: IMAGE.value })).toThrow(
      'ran in an image without a start time',
    );
    expect(() => read({ ...claimed, startedAt: NOW })).toThrow(
      'has a start time without an image',
    );
  });
});

describe('a run reached through its transitions', () => {
  const readBack = (run: Run): Run =>
    Run.rehydrate({
      ...run,
      ...run.ordered,
      attempt: run.attempt.number,
      suspendedAttempts: run.suspendedAttempts.map((each) => each.number),
      unfetchedAttempts: run.unfetchedAttempts.map((each) => each.number),
      heldAttempts: run.heldAttempts.map((each) => each.number),
      timedOutAttempts: run.timedOutAttempts.map((each) => each.number),
      retryProbeAttempts: run.retryProbeAttempts.map((each) => each.number),
      stage: stageFrom({ id: run.id.value, ...stageRowOf(run.stage) }),
    });

  it('reads back from its row to the same stage', () => {
    fc.assert(
      fc.property(ordering, steps, (kind, each) => {
        for (const { after } of walk(kind, each)) {
          expect(readBack(after).stage).toEqual(after.stage);
        }
      }),
      { numRuns: 1_000 },
    );
  });
});
