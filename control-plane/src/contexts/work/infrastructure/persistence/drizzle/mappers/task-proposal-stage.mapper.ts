import { InconsistentStateError } from '@shared-kernel/domain/exceptions/inconsistent-state.error';
import { nonEmpty } from '@shared-kernel/domain/non-empty';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import type { ProposalStage } from '@work/domain/entities/task-proposal.entity';
import type { ProposalState } from '@work/domain/lifecycles/task-proposal.lifecycle';
import { DismissalReason } from '@work/domain/value-objects/dismissal-reason.vo';
import { ProposalPosition } from '@work/domain/value-objects/proposal-position.vo';

export interface StoredProposalStage {
  readonly position: ProposalPosition;
  readonly state: ProposalState;
  readonly taskId: string | null;
  readonly decidedAt: Date | null;
  readonly replacedBy: number | null;
  readonly dismissedBecause: string | null;
}

const inconsistent = (problem: string): InconsistentStateError =>
  new InconsistentStateError('task proposal', problem);

const decidedAtOf = (state: ProposalState, decidedAt: Date | null): Date => {
  if (!decidedAt) {
    throw inconsistent(`is ${state} but was decided at no time`);
  }

  return decidedAt;
};

const laterOf = (
  position: ProposalPosition,
  replacedBy: number | null,
): ProposalPosition | null => {
  if (replacedBy === null) {
    return null;
  }

  const by = ProposalPosition.of(replacedBy);

  if (!position.isBefore(by)) {
    throw inconsistent('is replaced by a proposal that does not come after it');
  }

  return by;
};

export const proposalStageOf = (stored: StoredProposalStage): ProposalStage => {
  const { state, taskId, decidedAt } = stored;

  if (state !== 'created' && nonEmpty(taskId)) {
    throw inconsistent(`is ${state} with a task`);
  }

  if (state !== 'replaced' && stored.replacedBy !== null) {
    throw inconsistent(`is ${state} and names a proposal that replaced it`);
  }

  if (state !== 'dismissed' && nonEmpty(stored.dismissedBecause)) {
    throw inconsistent(`is ${state} with a reason why it was dismissed`);
  }

  switch (state) {
    case 'open':
      if (decidedAt) {
        throw inconsistent('is open but was decided');
      }

      return { kind: state };
    case 'created':
      if (!nonEmpty(taskId)) {
        throw inconsistent(`is ${state} without a task`);
      }

      return {
        kind: state,
        taskId: TaskId.of(taskId),
        decidedAt: decidedAtOf(state, decidedAt),
      };
    case 'replaced':
      return {
        kind: state,
        decidedAt: decidedAtOf(state, decidedAt),
        replacedBy: laterOf(stored.position, stored.replacedBy),
      };
    case 'accepted':
      return { kind: state, decidedAt: decidedAtOf(state, decidedAt) };
    case 'dismissed':
      return {
        kind: state,
        decidedAt: decidedAtOf(state, decidedAt),
        because: DismissalReason.fromInput(stored.dismissedBecause),
      };
  }
};
