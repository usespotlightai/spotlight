import { InconsistentStateError } from '@shared-kernel/domain/exceptions/inconsistent-state.error';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { DismissalReason } from '@work/domain/value-objects/dismissal-reason.vo';
import { ProposalPosition } from '@work/domain/value-objects/proposal-position.vo';
import {
  proposalStageOf,
  type StoredProposalStage,
} from '@work/infrastructure/persistence/drizzle/mappers/task-proposal-stage.mapper';
import { describe, expect, it } from 'vitest';

const AT = new Date('2026-11-16T09:00:00.000Z');

const open: StoredProposalStage = {
  position: ProposalPosition.of(2),
  state: 'open',
  taskId: null,
  decidedAt: null,
  replacedBy: null,
  dismissedBecause: null,
};

const rejected = (problem: string) =>
  new InconsistentStateError('task proposal', problem);

describe('proposalStageOf', () => {
  it('names a task once, and only once, the proposal has created it', () => {
    expect(
      proposalStageOf({
        ...open,
        state: 'created',
        taskId: 'task_1',
        decidedAt: AT,
      }),
    ).toEqual({ kind: 'created', taskId: TaskId.of('task_1'), decidedAt: AT });
    expect(() =>
      proposalStageOf({ ...open, state: 'created', decidedAt: AT }),
    ).toThrow(rejected('is created without a task'));
    expect(() =>
      proposalStageOf({
        ...open,
        state: 'accepted',
        taskId: 'task_1',
        decidedAt: AT,
      }),
    ).toThrow(rejected('is accepted with a task'));
  });

  it('is decided at a time once, and only once, it is no longer open', () => {
    expect(proposalStageOf(open)).toEqual({ kind: 'open' });
    expect(
      proposalStageOf({ ...open, state: 'dismissed', decidedAt: AT }),
    ).toEqual({ kind: 'dismissed', decidedAt: AT, because: null });
    expect(() => proposalStageOf({ ...open, decidedAt: AT })).toThrow(
      rejected('is open but was decided'),
    );
    expect(() => proposalStageOf({ ...open, state: 'replaced' })).toThrow(
      rejected('is replaced but was decided at no time'),
    );
    expect(() =>
      proposalStageOf({ ...open, state: 'created', taskId: 'task_1' }),
    ).toThrow(rejected('is created but was decided at no time'));
  });

  it('names a proposal that replaced it only while it is replaced', () => {
    expect(
      proposalStageOf({
        ...open,
        state: 'replaced',
        decidedAt: AT,
        replacedBy: 3,
      }),
    ).toEqual({
      kind: 'replaced',
      decidedAt: AT,
      replacedBy: ProposalPosition.of(3),
    });
    expect(
      proposalStageOf({ ...open, state: 'replaced', decidedAt: AT }),
    ).toEqual({ kind: 'replaced', decidedAt: AT, replacedBy: null });
    expect(() => proposalStageOf({ ...open, replacedBy: 3 })).toThrow(
      rejected('is open and names a proposal that replaced it'),
    );
  });

  it('is replaced only by a proposal that comes after it', () => {
    expect(() =>
      proposalStageOf({
        ...open,
        state: 'replaced',
        decidedAt: AT,
        replacedBy: 1,
      }),
    ).toThrow(
      rejected('is replaced by a proposal that does not come after it'),
    );
  });

  it('keeps why a person dismissed it, and only then', () => {
    const dismissed = { ...open, state: 'dismissed', decidedAt: AT } as const;

    expect(
      proposalStageOf({ ...dismissed, dismissedBecause: 'Too risky' }),
    ).toEqual({
      kind: 'dismissed',
      decidedAt: AT,
      because: DismissalReason.of('Too risky'),
    });
    expect(proposalStageOf(dismissed)).toMatchObject({ because: null });
    expect(() =>
      proposalStageOf({ ...open, dismissedBecause: 'Too risky' }),
    ).toThrow(rejected('is open with a reason why it was dismissed'));
  });
});
