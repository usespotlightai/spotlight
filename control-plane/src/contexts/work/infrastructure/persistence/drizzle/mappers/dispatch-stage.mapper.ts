import { InconsistentStateError } from '@shared-kernel/domain/exceptions/inconsistent-state.error';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import type { DispatchStage } from '@work/domain/aggregates/dispatch.aggregate';
import { DispatchOrder } from '@work/domain/value-objects/dispatch-order.vo';
import type { dispatch } from '@work/infrastructure/persistence/drizzle/schemas/dispatch.schema';

type StagedRow = Pick<
  typeof dispatch.$inferSelect,
  'id' | 'kind' | 'order' | 'enqueued' | 'refused'
>;

export const dispatchStageOf = (row: StagedRow): DispatchStage => {
  if (row.refused !== null) {
    if (row.enqueued) {
      throw new InconsistentStateError(
        'dispatch',
        'was both refused and enqueued',
      );
    }

    if (row.order) {
      throw new InconsistentStateError(
        'dispatch',
        'was refused but keeps its order',
      );
    }

    return { kind: 'refused', because: row.refused };
  }

  if (row.enqueued) {
    if (row.order) {
      throw new InconsistentStateError(
        'dispatch',
        'was enqueued but keeps its order',
      );
    }

    return { kind: 'enqueued' };
  }

  if (!row.order) {
    throw new InconsistentStateError(
      'dispatch',
      row.kind === 'trial'
        ? 'is a trial without the order its requester enqueues'
        : 'waits to be enqueued without an order',
    );
  }

  return {
    kind: 'ordered',
    order: DispatchOrder.of({
      kind: DispatchOrder.kindFor(row.kind),
      runId: RunId.of(row.id),
      snapshot: row.order,
    }),
  };
};
