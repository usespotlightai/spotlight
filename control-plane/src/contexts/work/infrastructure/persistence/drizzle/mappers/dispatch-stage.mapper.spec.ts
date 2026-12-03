import { InconsistentStateError } from '@shared-kernel/domain/exceptions/inconsistent-state.error';
import { dispatchStageOf } from '@work/infrastructure/persistence/drizzle/mappers/dispatch-stage.mapper';
import { describe, expect, it } from 'vitest';

const ordered: Parameters<typeof dispatchStageOf>[0] = {
  id: 'run_1',
  kind: 'task',
  order: { taskId: 'task_1' },
  enqueued: false,
  refused: null,
};

const rejected = (problem: string) =>
  new InconsistentStateError('dispatch', problem);

describe('dispatchStageOf', () => {
  it('reads an ordered, an enqueued and a refused dispatch', () => {
    expect(dispatchStageOf(ordered).kind).toBe('ordered');
    expect(
      dispatchStageOf({ ...ordered, order: null, enqueued: true }),
    ).toEqual({ kind: 'enqueued' });
    expect(
      dispatchStageOf({ ...ordered, order: null, refused: 'withdrawn' }),
    ).toEqual({ kind: 'refused', because: 'withdrawn' });
  });

  it('rejects a dispatch both refused and enqueued', () => {
    expect(() =>
      dispatchStageOf({
        ...ordered,
        order: null,
        enqueued: true,
        refused: 'withdrawn',
      }),
    ).toThrow(rejected('was both refused and enqueued'));
  });

  it('rejects a dispatch that waits to be enqueued without an order', () => {
    expect(() => dispatchStageOf({ ...ordered, order: null })).toThrow(
      rejected('waits to be enqueued without an order'),
    );
    expect(() =>
      dispatchStageOf({ ...ordered, kind: 'trial', order: null }),
    ).toThrow(rejected('is a trial without the order its requester enqueues'));
  });

  it('rejects an enqueued or refused dispatch that keeps its order', () => {
    expect(() => dispatchStageOf({ ...ordered, enqueued: true })).toThrow(
      rejected('was enqueued but keeps its order'),
    );
    expect(() => dispatchStageOf({ ...ordered, refused: 'withdrawn' })).toThrow(
      rejected('was refused but keeps its order'),
    );
  });
});
