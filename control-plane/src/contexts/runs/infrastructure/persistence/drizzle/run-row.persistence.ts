import { InvalidRunOrderError } from '@runs/domain/exceptions/invalid-run-order.error';
import { ExitCode } from '@runs/domain/value-objects/exit-code.vo';
import { HandedOverFile } from '@runs/domain/value-objects/handed-over-file.vo';
import { HandoverReport } from '@runs/domain/value-objects/handover-report.vo';
import { Handover } from '@runs/domain/value-objects/handover.vo';
import { HarnessSession } from '@runs/domain/value-objects/harness-session.vo';
import { RunFailure } from '@runs/domain/value-objects/run-failure.vo';
import { RunOutcome } from '@runs/domain/value-objects/run-outcome.vo';
import {
  type RunSoFar,
  type RunStage,
  soFarIn,
  type StartedIn,
} from '@runs/domain/value-objects/run-state';
import {
  type KeptTurn,
  type PendingTurn,
  RunTurn,
} from '@runs/domain/value-objects/run-turn.vo';
import type { run } from '@runs/infrastructure/persistence/drizzle/schemas/run.schema';
import { InconsistentStateError } from '@shared-kernel/domain/exceptions/inconsistent-state.error';
import { nonEmpty } from '@shared-kernel/domain/non-empty';
import { CheckoutHead } from '@shared-kernel/domain/value-objects/checkout-head.vo';
import { PoolId } from '@shared-kernel/domain/value-objects/pool-id.vo';
import { RunnerId } from '@shared-kernel/domain/value-objects/runner-id.vo';
import { RunnerImage } from '@shared-kernel/domain/value-objects/runner-image.vo';
import { RunnerPlacement } from '@shared-kernel/domain/value-objects/runner-placement.vo';
import { RunnerReservation } from '@shared-kernel/domain/value-objects/runner-reservation.vo';
import { WorkingCopyRequirement } from '@shared-kernel/domain/value-objects/working-copy-requirement.vo';

type Row = typeof run.$inferSelect;

export const storedAs = <T>(id: string, read: () => T): T => {
  try {
    return read();
  } catch (error) {
    if (error instanceof InvalidRunOrderError) {
      throw new InconsistentStateError(
        'run',
        `has an order that no longer reads: ${error.message} (${id})`,
      );
    }

    throw error;
  }
};

export const placementFrom = (
  row: Pick<
    Row,
    'placement' | 'placementImage' | 'workingCopies' | 'workingCopyStore'
  >,
): RunnerPlacement =>
  RunnerPlacement.ofLabelGroups(
    row.placement,
    nonEmpty(row.placementImage) ? RunnerImage.of(row.placementImage) : null,
  ).keeping(
    WorkingCopyRequirement.parse(row.workingCopies, row.workingCopyStore),
  );

export const workingCopiesOf = (
  placement: RunnerPlacement,
): Pick<Row, 'workingCopies' | 'workingCopyStore'> => ({
  workingCopies: placement.workingCopies.kind,
  workingCopyStore: placement.workingCopies.store?.value ?? null,
});

export type StageRow = Pick<
  Row,
  | 'id'
  | 'state'
  | 'claimedBy'
  | 'leaseExpiresAt'
  | 'stopRequestedAt'
  | 'ranIn'
  | 'startedAt'
  | 'endedAt'
  | 'exitCode'
  | 'detail'
  | 'failure'
  | 'failureAttempts'
  | 'stopped'
  | 'turn'
  | 'turnReport'
  | 'suspendedAt'
  | 'reservedFor'
  | 'reservedPool'
  | 'reservedUntil'
>;

const inconsistent = (reason: string): never => {
  throw new InconsistentStateError('run', reason);
};

const outcomeOf = (outcome: RunOutcome | null) => ({
  exitCode: outcome?.exitCode.value ?? null,
  detail: outcome?.detail ?? null,
  failureAttempts: outcome?.attempts ?? null,
  failure: outcome?.failure?.code ?? null,
  stopped: outcome?.stopped ?? false,
});

const outcomeFrom = (row: StageRow): RunOutcome | null =>
  row.exitCode === null
    ? null
    : RunOutcome.rehydrate({
        exitCode: ExitCode.of(row.exitCode),
        failure: nonEmpty(row.failure) ? RunFailure.of(row.failure) : null,
        detail: row.detail,
        attempts: row.failureAttempts,
        stopped: row.stopped,
      });

const turnOf = (turn: RunTurn | null) => {
  if (!turn) {
    return { turn: null, turnReport: null, suspendedAt: null };
  }

  const { handover, session, heads } = turn.report;

  return {
    turn: turn.state,
    suspendedAt: turn.suspendedAt,
    turnReport: {
      handover: handover && {
        next: handover.next,
        note: handover.note,
        suggest: handover.suggest,
        attachments: handover.attachments.map((each) => ({
          id: each.id,
          name: each.name,
          contentType: each.contentType,
          size: each.size,
        })),
      },
      session: session?.value ?? null,
      heads: heads.map((each) => each.parts),
      reportedBy: turn.reportedBy.value,
    },
  };
};

const turnFrom = (row: StageRow): PendingTurn | KeptTurn | null => {
  if (row.turn === null) {
    return null;
  }

  if (row.turnReport === null || row.suspendedAt === null) {
    throw new InconsistentStateError(
      'run',
      `holds a turn without its report (${row.id})`,
    );
  }

  const { handover, session, heads, reportedBy } = row.turnReport;

  return RunTurn.rehydrate({
    state: row.turn,
    report: HandoverReport.of({
      handover: handover
        ? Handover.of({
            next: handover.next,
            note: handover.note,
            suggest: handover.suggest,
            attachments: handover.attachments.map((each) =>
              HandedOverFile.of(each),
            ),
          })
        : null,
      session:
        typeof session === 'string' && session !== ''
          ? HarnessSession.of(session)
          : null,
      heads: heads.map((each) => CheckoutHead.rehydrate(each)),
    }),
    reportedBy: RunnerId.of(reportedBy),
    suspendedAt: row.suspendedAt,
  });
};

const reservationFrom = (row: StageRow): RunnerReservation | null =>
  nonEmpty(row.reservedFor) && nonEmpty(row.reservedPool) && row.reservedUntil
    ? RunnerReservation.of(
        RunnerId.of(row.reservedFor),
        PoolId.of(row.reservedPool),
        row.reservedUntil,
      )
    : null;

const startedFrom = (row: StageRow): StartedIn | null => {
  const ranIn = nonEmpty(row.ranIn) ? RunnerImage.of(row.ranIn) : null;

  if (ranIn && row.startedAt) {
    return { ranIn, at: row.startedAt };
  }
  if (ranIn) {
    return inconsistent(`ran in an image without a start time (${row.id})`);
  }
  if (row.startedAt) {
    return inconsistent(`has a start time without an image (${row.id})`);
  }

  return null;
};

export const stageRowOf = (stage: RunStage): Omit<StageRow, 'id'> => {
  const { started, stopRequestedAt } = soFarIn(stage);
  const reservation = stage.kind === 'queued' ? stage.reservation : null;
  const ended =
    stage.kind === 'completed' ||
    stage.kind === 'failed' ||
    stage.kind === 'cancelled'
      ? stage
      : null;

  return {
    state: stage.kind,
    claimedBy:
      stage.kind === 'claimed' ? stage.by.value : (ended?.by?.value ?? null),
    leaseExpiresAt: stage.kind === 'claimed' ? stage.leaseExpiresAt : null,
    stopRequestedAt,
    ranIn: started?.ranIn.value ?? null,
    startedAt: started?.at ?? null,
    endedAt: ended?.endedAt ?? null,
    ...outcomeOf(
      stage.kind === 'queued' || stage.kind === 'claimed'
        ? null
        : stage.outcome,
    ),
    ...turnOf(stage.kind === 'suspended' ? stage.turn : null),
    reservedFor: reservation?.runner.value ?? null,
    reservedPool: reservation?.pool.value ?? null,
    reservedUntil: reservation?.until ?? null,
  };
};

export const stageFrom = (row: StageRow): RunStage => {
  const { state } = row;
  const outcome = outcomeFrom(row);
  const turn = turnFrom(row);
  const reservation = reservationFrom(row);
  const by = nonEmpty(row.claimedBy) ? RunnerId.of(row.claimedBy) : null;
  const soFar: RunSoFar = {
    started: startedFrom(row),
    stopRequestedAt: row.stopRequestedAt,
  };
  if (state !== 'completed' && state !== 'failed' && state !== 'cancelled') {
    if (row.endedAt) {
      inconsistent('has an end time exactly when it has ended');
    }
    if (state !== 'suspended' && outcome) {
      inconsistent(`is ${state} yet has an outcome`);
    }
  }
  if (state !== 'queued' && reservation) {
    inconsistent(`is ${state} yet still reserved for a runner`);
  }
  if (state !== 'suspended' && turn) {
    inconsistent('holds a turn only while it is suspended, and always then');
  }
  if (state !== 'claimed' && row.leaseExpiresAt) {
    inconsistent(`is ${state} yet still leased by a runner`);
  }

  switch (state) {
    case 'queued':
      if (by) {
        return inconsistent(`is ${state} yet still leased by a runner`);
      }
      if (soFar.stopRequestedAt) {
        return inconsistent(`is ${state} yet a person asked it to stop`);
      }
      if (soFar.started) {
        return inconsistent(`is ${state} yet has started`);
      }

      return { kind: state, reservation };
    case 'claimed':
      return {
        kind: state,
        by: by ?? inconsistent(`is ${state} by nobody`),
        leaseExpiresAt:
          row.leaseExpiresAt ?? inconsistent(`is ${state} with no lease`),
        ...soFar,
      };
    case 'suspended': {
      if (by) {
        return inconsistent(`is ${state} yet still leased by a runner`);
      }

      const suspended = {
        kind: state,
        outcome:
          outcome ??
          inconsistent('is suspended without a hand-over its requester takes'),
        started: soFar.started,
      };
      const held =
        turn ??
        inconsistent(
          'holds a turn only while it is suspended, and always then',
        );

      if (held.state === 'pending') {
        return {
          ...suspended,
          turn: held,
          stopRequestedAt: soFar.stopRequestedAt,
        };
      }
      if (soFar.stopRequestedAt) {
        return inconsistent('keeps its turn though a person asked it to stop');
      }

      return { ...suspended, turn: held, stopRequestedAt: null };
    }
    case 'completed':
    case 'failed':
    case 'cancelled':
      return {
        kind: state,
        outcome:
          outcome ??
          inconsistent(`is ${state} without an outcome that ends it so`),
        endedAt:
          row.endedAt ??
          inconsistent('has an end time exactly when it has ended'),
        by,
        ...soFar,
      };
  }
};
