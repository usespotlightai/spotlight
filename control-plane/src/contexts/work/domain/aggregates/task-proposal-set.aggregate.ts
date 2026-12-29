import { EventRecorder } from '@shared-kernel/domain/event-recorder';
import { InconsistentStateError } from '@shared-kernel/domain/exceptions/inconsistent-state.error';
import { itemAt } from '@shared-kernel/domain/item-at';
import type { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import type { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import type { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { TaskProposal } from '@work/domain/entities/task-proposal.entity';
import { ProposalAccepted } from '@work/domain/events/proposal-accepted.event';
import { TaskProposalAcceptanceFailed } from '@work/domain/events/task-proposal-acceptance-failed.event';
import { TaskProposalBecameTask } from '@work/domain/events/task-proposal-became-task.event';
import { TaskProposalDismissed } from '@work/domain/events/task-proposal-dismissed.event';
import { TaskProposalRestored } from '@work/domain/events/task-proposal-restored.event';
import { TaskProposalsReplaced } from '@work/domain/events/task-proposals-replaced.event';
import { TaskProposedByRun } from '@work/domain/events/task-proposed-by-run.event';
import { InvalidTaskProposalError } from '@work/domain/exceptions/invalid-task-proposal.error';
import {
  type NumberedProposal,
  ProposalList,
} from '@work/domain/services/proposal-list';
import type { Attachment } from '@work/domain/value-objects/attachment.vo';
import type { Branch } from '@work/domain/value-objects/branch.vo';
import type { DismissalReason } from '@work/domain/value-objects/dismissal-reason.vo';
import { ProposalOrigin } from '@work/domain/value-objects/proposal-origin.vo';
import type { ProposalPlacement } from '@work/domain/value-objects/proposal-placement.vo';
import { ProposalPosition } from '@work/domain/value-objects/proposal-position.vo';
import type { TaskDescription } from '@work/domain/value-objects/task-description.vo';
import type { TaskTitle } from '@work/domain/value-objects/task-title.vo';

export interface TaskProposalEntry {
  readonly runId: RunId;
  readonly proposedAt: Date;
  readonly attachments: readonly Attachment[];
  readonly proposal: TaskProposal;
}

export interface ProposingTask {
  readonly id: TaskId;
  readonly currentRunId: RunId | null;
}

export class TaskProposalSet extends EventRecorder {
  private constructor(
    readonly taskId: TaskId,
    readonly workspaceId: WorkspaceId,
    readonly entries: readonly TaskProposalEntry[],
    readonly version: number,
  ) {
    super();
  }

  static start(input: {
    taskId: TaskId;
    workspaceId: WorkspaceId;
  }): TaskProposalSet {
    return new TaskProposalSet(input.taskId, input.workspaceId, [], 0);
  }

  static rehydrate(input: {
    taskId: TaskId;
    workspaceId: WorkspaceId;
    entries: readonly TaskProposalEntry[];
    version: number;
  }): TaskProposalSet {
    if (
      input.entries.some((each, at) => each.proposal.position.value !== at + 1)
    ) {
      throw new InconsistentStateError(
        'task proposal set',
        'numbers its proposals with a gap',
      );
    }

    return new TaskProposalSet(
      input.taskId,
      input.workspaceId,
      input.entries,
      input.version,
    );
  }

  get proposals(): readonly NumberedProposal[] {
    return this.entries.map((each, at) => ({
      number: at + 1,
      proposal: each.proposal,
    }));
  }

  /** The number of the proposal with this title, whatever became of it. */
  numberTitled(title: TaskTitle): number | null {
    return (
      this.proposals.find(({ proposal }) => proposal.title.equals(title))
        ?.number ?? null
    );
  }

  get nextNumber(): number {
    return this.entries.length + 1;
  }

  entryOf(number: number): TaskProposalEntry {
    const entry = itemAt(this.entries, number - 1);

    if (!entry) {
      throw new InvalidTaskProposalError(
        `Task ${this.taskId.value} has no proposal ${number}.`,
      );
    }

    return entry;
  }

  assertProposableBy(by: ProposingTask, runId: RunId): void {
    if (!by.id.equals(this.taskId) || !by.currentRunId?.equals(runId)) {
      throw new InvalidTaskProposalError(
        `Only the run working task ${this.taskId.value} can propose tasks.`,
      );
    }
  }

  numberFor(by: ProposingTask, runId: RunId): number {
    this.assertProposableBy(by, runId);

    return this.nextNumber;
  }

  openOf(runId: RunId): number {
    return this.openEntriesOf(runId).length;
  }

  /** When the run made the newest of its proposals that are still open; null where none is. */
  newestOpenOf(runId: RunId): Date | null {
    // The servers that take proposals have their own clocks, so the last one is not always the newest.
    return this.openEntriesOf(runId).reduce<Date | null>(
      (newest, { proposedAt }) =>
        newest === null || proposedAt > newest ? proposedAt : newest,
      null,
    );
  }

  private openEntriesOf(runId: RunId): readonly TaskProposalEntry[] {
    return this.entries.filter(
      (each) => each.runId.equals(runId) && each.proposal.isOpen,
    );
  }

  propose(input: {
    by: ProposingTask;
    runId: RunId;
    placement: ProposalPlacement;
    title: TaskTitle;
    description: TaskDescription | null;
    base: Branch | null;
    attachments?: readonly Attachment[];
    replaces?: readonly number[];
    blockedBy?: readonly number[];
    blockedByTasks?: readonly TaskId[];
    at: Date;
  }): TaskProposalSet {
    const number = this.numberFor(input.by, input.runId);
    const replacing = ProposalList.replacedBy(
      this.proposals,
      input.replaces ?? [],
      ProposalPosition.of(number),
      input.at,
    );
    const replaced = replacing.reduce<TaskProposalSet>(
      (set, proposal) => set.changed(proposal),
      this,
    );
    const proposed = replaced.with([
      ...replaced.entries,
      {
        runId: input.runId,
        proposedAt: input.at,
        attachments: input.attachments ?? [],
        proposal: TaskProposal.open({
          position: ProposalPosition.of(number),
          placement: input.placement,
          title: input.title,
          description: input.description,
          base: input.base,
          blockedBy: ProposalList.positionsOf(
            replaced.proposals,
            input.blockedBy ?? [],
          ),
          blockedByTasks: input.blockedByTasks ?? [],
        }),
      },
    ]);

    for (const runId of this.runsOf(replacing)) {
      proposed.record(
        new TaskProposalsReplaced(
          this.taskId,
          this.workspaceId,
          runId,
          replacing
            .filter((each) => this.runOf(each).equals(runId))
            .map((each) => each.position.value),
        ),
      );
    }

    proposed.record(
      new TaskProposedByRun(this.taskId, this.workspaceId, input.runId, number),
    );

    return proposed;
  }

  accept(number: number, by: UserId, at: Date): TaskProposalSet {
    const entry = this.entryOf(number);
    const proposal = entry.proposal.accept(at);
    const blockedBy = ProposalList.blockersOf(this.proposals, proposal);
    const accepted = this.changed(proposal);

    accepted.record(
      new ProposalAccepted(
        ProposalOrigin.byTask({ taskId: this.taskId, number }),
        this.workspaceId,
        proposal.placement,
        proposal.title,
        proposal.description,
        proposal.base,
        entry.attachments,
        by,
        blockedBy,
      ),
    );

    return accepted;
  }

  proposalBecame(number: number, taskId: TaskId, at: Date): TaskProposalSet {
    const entry = this.entryOf(number);

    if (entry.proposal.becameTask && entry.proposal.taskId?.equals(taskId)) {
      return this;
    }

    const became = this.changed(entry.proposal.createdAs(taskId, at));

    became.record(
      new TaskProposalBecameTask(
        this.taskId,
        this.workspaceId,
        entry.runId,
        number,
        taskId,
      ),
    );

    return became;
  }

  recordAcceptanceFailure(number: number): TaskProposalSet {
    const entry = this.entryOf(number);

    if (!entry.proposal.awaitsTask) {
      return this;
    }

    const reopened = this.changed(entry.proposal.reopen());

    reopened.record(
      new TaskProposalAcceptanceFailed(
        this.taskId,
        this.workspaceId,
        entry.runId,
        number,
      ),
    );

    return reopened;
  }

  dismiss(
    number: number,
    at: Date,
    because: DismissalReason | null = null,
  ): TaskProposalSet {
    const entry = this.entryOf(number);
    const dismissed = this.changed(entry.proposal.dismiss(at, because));

    dismissed.record(
      new TaskProposalDismissed(
        this.taskId,
        this.workspaceId,
        entry.runId,
        number,
      ),
    );

    return dismissed;
  }

  restore(number: number): TaskProposalSet {
    const entry = this.entryOf(number);
    const restored = this.changed(entry.proposal.restore());

    restored.record(
      new TaskProposalRestored(
        this.taskId,
        this.workspaceId,
        entry.runId,
        number,
      ),
    );

    return restored;
  }

  private runOf(proposal: TaskProposal): RunId {
    return this.entryOf(proposal.position.value).runId;
  }

  private runsOf(proposals: readonly TaskProposal[]): readonly RunId[] {
    return proposals
      .map((each) => this.runOf(each))
      .filter(
        (runId, at, all) => all.findIndex((one) => one.equals(runId)) === at,
      );
  }

  private changed(proposal: TaskProposal): TaskProposalSet {
    return this.with(
      this.entries.map((each) =>
        each.proposal.equals(proposal) ? { ...each, proposal } : each,
      ),
    );
  }

  private with(entries: readonly TaskProposalEntry[]): TaskProposalSet {
    const next = new TaskProposalSet(
      this.taskId,
      this.workspaceId,
      entries,
      this.version,
    );

    next.inheritEvents(this);

    return next;
  }
}
