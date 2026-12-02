import { InconsistentStateError } from '@shared-kernel/domain/exceptions/inconsistent-state.error';
import type { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import {
  type ProposalState,
  TASK_PROPOSAL_LIFECYCLE,
} from '@work/domain/lifecycles/task-proposal.lifecycle';
import type { Branch } from '@work/domain/value-objects/branch.vo';
import type { ProposalPlacement } from '@work/domain/value-objects/proposal-placement.vo';
import type { ProposalPosition } from '@work/domain/value-objects/proposal-position.vo';
import type { TaskDescription } from '@work/domain/value-objects/task-description.vo';
import type { TaskTitle } from '@work/domain/value-objects/task-title.vo';

export const proposalBlocks = (state: ProposalState): boolean =>
  state !== 'dismissed' && state !== 'replaced';

const distinct = <T extends { equals(other: T): boolean }>(
  items: readonly T[],
): readonly T[] =>
  items.filter(
    (each, at) => items.findIndex((other) => other.equals(each)) === at,
  );

const assertEarlier = (
  position: ProposalPosition,
  blockedBy: readonly ProposalPosition[],
): void => {
  if (blockedBy.some((each) => each.value >= position.value)) {
    throw new InconsistentStateError(
      'task proposal',
      'waits for a proposal that comes after it',
    );
  }
};

export class TaskProposal {
  private constructor(
    readonly position: ProposalPosition,
    readonly placement: ProposalPlacement,
    readonly title: TaskTitle,
    readonly description: TaskDescription | null,
    readonly base: Branch | null,
    readonly state: ProposalState,
    readonly taskId: TaskId | null,
    readonly decidedAt: Date | null,
    readonly blockedBy: readonly ProposalPosition[] = [],
    readonly blockedByTasks: readonly TaskId[] = [],
  ) {}

  static open(input: {
    position: ProposalPosition;
    placement: ProposalPlacement;
    title: TaskTitle;
    description: TaskDescription | null;
    base: Branch | null;
    blockedBy?: readonly ProposalPosition[];
    blockedByTasks?: readonly TaskId[];
  }): TaskProposal {
    assertEarlier(input.position, input.blockedBy ?? []);

    return new TaskProposal(
      input.position,
      input.placement,
      input.title,
      input.description,
      input.base,
      'open',
      null,
      null,
      distinct(input.blockedBy ?? []),
      distinct(input.blockedByTasks ?? []),
    );
  }

  static rehydrate(input: {
    position: ProposalPosition;
    placement: ProposalPlacement;
    title: TaskTitle;
    description: TaskDescription | null;
    base: Branch | null;
    state: ProposalState;
    taskId: TaskId | null;
    decidedAt: Date | null;
    blockedBy?: readonly ProposalPosition[];
    blockedByTasks?: readonly TaskId[];
  }): TaskProposal {
    if ((input.state === 'created') !== (input.taskId !== null)) {
      throw new InconsistentStateError(
        'task proposal',
        `is ${input.state} ${input.taskId ? 'with' : 'without'} a task`,
      );
    }

    const blockedBy = input.blockedBy ?? [];

    assertEarlier(input.position, blockedBy);

    return new TaskProposal(
      input.position,
      input.placement,
      input.title,
      input.description,
      input.base,
      input.state,
      input.taskId,
      input.decidedAt,
      distinct(blockedBy),
      distinct(input.blockedByTasks ?? []),
    );
  }

  get isOpen(): boolean {
    return this.state === 'open';
  }

  get awaitsTask(): boolean {
    return this.state === 'accepted';
  }

  get blocks(): boolean {
    return proposalBlocks(this.state);
  }

  get becameTask(): boolean {
    return this.state === 'created';
  }

  accept(at: Date): TaskProposal {
    return this.with({
      state: TASK_PROPOSAL_LIFECYCLE.next('accept', this.state),
      decidedAt: at,
    });
  }

  createdAs(taskId: TaskId, at: Date): TaskProposal {
    return this.with({
      state: TASK_PROPOSAL_LIFECYCLE.next('create', this.state),
      taskId,
      decidedAt: at,
    });
  }

  reopen(): TaskProposal {
    return this.with({
      state: TASK_PROPOSAL_LIFECYCLE.next('reopen', this.state),
      decidedAt: null,
    });
  }

  dismiss(at: Date): TaskProposal {
    return this.with({
      state: TASK_PROPOSAL_LIFECYCLE.next('dismiss', this.state),
      decidedAt: at,
    });
  }

  replace(at: Date): TaskProposal {
    return this.with({
      state: TASK_PROPOSAL_LIFECYCLE.next('replace', this.state),
      decidedAt: at,
    });
  }

  restore(): TaskProposal {
    return this.with({
      state: TASK_PROPOSAL_LIFECYCLE.next('restore', this.state),
      decidedAt: null,
    });
  }

  equals(other: TaskProposal): boolean {
    return this.position.equals(other.position);
  }

  private with(part: {
    state: ProposalState;
    taskId?: TaskId | null;
    decidedAt: Date | null;
  }): TaskProposal {
    return new TaskProposal(
      this.position,
      this.placement,
      this.title,
      this.description,
      this.base,
      part.state,
      part.taskId !== undefined ? part.taskId : this.taskId,
      part.decidedAt,
      this.blockedBy,
      this.blockedByTasks,
    );
  }
}
