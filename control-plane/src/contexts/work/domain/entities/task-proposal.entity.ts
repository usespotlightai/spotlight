import { InconsistentStateError } from '@shared-kernel/domain/exceptions/inconsistent-state.error';
import type { StateOf } from '@shared-kernel/domain/lifecycle';
import type { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import {
  type ProposalState,
  TASK_PROPOSAL_LIFECYCLE,
} from '@work/domain/lifecycles/task-proposal.lifecycle';
import type { Branch } from '@work/domain/value-objects/branch.vo';
import type { DismissalReason } from '@work/domain/value-objects/dismissal-reason.vo';
import type { ProposalPlacement } from '@work/domain/value-objects/proposal-placement.vo';
import type { ProposalPosition } from '@work/domain/value-objects/proposal-position.vo';
import type { TaskDescription } from '@work/domain/value-objects/task-description.vo';
import type { TaskTitle } from '@work/domain/value-objects/task-title.vo';

export type ProposalStage = StateOf<
  ProposalState,
  {
    open: object;
    accepted: { readonly decidedAt: Date };
    created: { readonly taskId: TaskId; readonly decidedAt: Date };
    dismissed: {
      readonly decidedAt: Date;
      readonly because: DismissalReason | null;
    };
    replaced: {
      readonly decidedAt: Date;
      readonly replacedBy: ProposalPosition | null;
    };
  }
>;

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
    readonly stage: ProposalStage,
    readonly blockedBy: readonly ProposalPosition[] = [],
    readonly blockedByTasks: readonly TaskId[] = [],
    // Whether the agent followed text from outside when it proposed this. Null where nobody noted it.
    readonly fromOutside: boolean | null = null,
  ) {}

  static open(input: {
    position: ProposalPosition;
    placement: ProposalPlacement;
    title: TaskTitle;
    description: TaskDescription | null;
    base: Branch | null;
    blockedBy?: readonly ProposalPosition[];
    blockedByTasks?: readonly TaskId[];
    fromOutside?: boolean | null;
  }): TaskProposal {
    assertEarlier(input.position, input.blockedBy ?? []);

    return new TaskProposal(
      input.position,
      input.placement,
      input.title,
      input.description,
      input.base,
      { kind: 'open' },
      distinct(input.blockedBy ?? []),
      distinct(input.blockedByTasks ?? []),
      input.fromOutside ?? null,
    );
  }

  static rehydrate(input: {
    position: ProposalPosition;
    placement: ProposalPlacement;
    title: TaskTitle;
    description: TaskDescription | null;
    base: Branch | null;
    stage: ProposalStage;
    blockedBy?: readonly ProposalPosition[];
    blockedByTasks?: readonly TaskId[];
    fromOutside?: boolean | null;
  }): TaskProposal {
    const blockedBy = input.blockedBy ?? [];

    assertEarlier(input.position, blockedBy);

    return new TaskProposal(
      input.position,
      input.placement,
      input.title,
      input.description,
      input.base,
      input.stage,
      distinct(blockedBy),
      distinct(input.blockedByTasks ?? []),
      input.fromOutside ?? null,
    );
  }

  get state(): ProposalState {
    return this.stage.kind;
  }

  get decidedAt(): Date | null {
    return this.stage.kind === 'open' ? null : this.stage.decidedAt;
  }

  get replacedBy(): ProposalPosition | null {
    return this.stage.kind === 'replaced' ? this.stage.replacedBy : null;
  }

  get dismissedBecause(): DismissalReason | null {
    return this.stage.kind === 'dismissed' ? this.stage.because : null;
  }

  get taskId(): TaskId | null {
    return this.stage.kind === 'created' ? this.stage.taskId : null;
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
      kind: TASK_PROPOSAL_LIFECYCLE.next('accept', this.state),
      decidedAt: at,
    });
  }

  createdAs(taskId: TaskId, at: Date): TaskProposal {
    return this.with({
      kind: TASK_PROPOSAL_LIFECYCLE.next('create', this.state),
      taskId,
      decidedAt: at,
    });
  }

  reopen(): TaskProposal {
    return this.with({
      kind: TASK_PROPOSAL_LIFECYCLE.next('reopen', this.state),
    });
  }

  dismiss(at: Date, because: DismissalReason | null = null): TaskProposal {
    return this.with({
      kind: TASK_PROPOSAL_LIFECYCLE.next('dismiss', this.state),
      decidedAt: at,
      because,
    });
  }

  replace(by: ProposalPosition, at: Date): TaskProposal {
    const kind = TASK_PROPOSAL_LIFECYCLE.next('replace', this.state);

    if (!this.position.isBefore(by)) {
      throw new InconsistentStateError(
        'task proposal',
        'is replaced by a proposal that does not come after it',
      );
    }

    return this.with({ kind, decidedAt: at, replacedBy: by });
  }

  restore(): TaskProposal {
    return this.with({
      kind: TASK_PROPOSAL_LIFECYCLE.next('restore', this.state),
    });
  }

  equals(other: TaskProposal): boolean {
    return this.position.equals(other.position);
  }

  private with(stage: ProposalStage): TaskProposal {
    return new TaskProposal(
      this.position,
      this.placement,
      this.title,
      this.description,
      this.base,
      stage,
      this.blockedBy,
      this.blockedByTasks,
      this.fromOutside,
    );
  }
}
