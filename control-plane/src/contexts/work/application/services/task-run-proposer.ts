import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import type { IdGeneratorPort } from '@shared-kernel/application/ports/id-generator.port';
import type { TaskToolContext } from '@work/application/ports/integration-tools.port';
import type { LineMapsPort } from '@work/application/ports/line-maps.port';
import type { AttachmentCopies } from '@work/application/services/attachment-copies';
import {
  type ProposalAnswer,
  type ProposalRequest,
  ProposalRequests,
} from '@work/application/services/proposal-request';
import { TaskProposalSet } from '@work/domain/aggregates/task-proposal-set.aggregate';
import type { Task } from '@work/domain/aggregates/task.aggregate';
import { TaskProposalVersionConflictError } from '@work/domain/exceptions/task-proposal-version-conflict.error';
import { UnknownStationError } from '@work/domain/exceptions/unknown-station.error';
import { UnknownTaskError } from '@work/domain/exceptions/unknown-task.error';
import type { TaskProposalSetRepository } from '@work/domain/repositories/task-proposal-set.repository';
import type { TaskRepository } from '@work/domain/repositories/task.repository';
import { ProposalList } from '@work/domain/services/proposal-list';
import { proposalPlacementWithin } from '@work/domain/services/proposal-placement-within';
import {
  PROPOSE_TASK,
  PULL_REQUEST,
} from '@work/domain/value-objects/built-in-tools';
import { ProposalPlacement } from '@work/domain/value-objects/proposal-placement.vo';
import { TaskDescription } from '@work/domain/value-objects/task-description.vo';
import type { TaskTitle } from '@work/domain/value-objects/task-title.vo';

export class TaskRunProposer {
  constructor(
    private readonly proposalSets: TaskProposalSetRepository,
    private readonly lines: LineMapsPort,
    private readonly tasks: Pick<TaskRepository, 'find' | 'blockersAmong'>,
    private readonly copies: AttachmentCopies,
    private readonly ids: IdGeneratorPort,
    private readonly clock: ClockPort,
  ) {}

  async propose(
    { runId, taskId }: TaskToolContext,
    request: ProposalRequest,
  ): Promise<ProposalAnswer> {
    const task = await this.tasks.find(taskId);

    if (!task) {
      throw new UnknownTaskError(taskId.value);
    }

    const line = await this.lines.findByStation(task.stationId);

    if (!line) {
      throw new UnknownStationError(task.stationId.value);
    }

    const blockedByTasks = await ProposalRequests.openTasksAmong(
      PROPOSE_TASK,
      { tasks: this.tasks, lines: this.lines },
      { workspaceId: task.workspaceId, teamId: line.teamId },
      request.blockedByTasks,
    );
    const placement = proposalPlacementWithin(
      await this.lines.ofTeam(line.teamId),
      request.named,
    );
    const set = await this.setOf(task);

    set.assertProposableBy(task, runId);

    const copied = this.ids.generate();
    const attachments = await this.copies.copy(
      task.workspaceId,
      task.attachmentsOf(request.attach),
      (place) => `${copied}-${place}`,
    );
    const proposed = await this.saved(task, set, (current) =>
      current.propose({
        by: task,
        runId,
        placement,
        title: request.title,
        description: request.description,
        base: request.base,
        replaces: request.replaces,
        blockedBy: request.blockedBy,
        blockedByTasks,
        attachments,
        at: this.clock.now(),
      }),
    );

    return {
      ...ProposalList.answered(proposed.proposals, request.replaces),
      blockedByTasks,
      next: 'A person decides whether to create it. Carry on and hand over as usual, and do not wait for it.',
    };
  }

  /** Proposes the rest of the task, which one of its pull requests leaves for another, as a task blocked by this one. */
  async proposeRest(
    { runId, taskId, stationId }: TaskToolContext,
    rest: { readonly title: TaskTitle; readonly pullRequest: string },
  ): Promise<number> {
    const task = await this.tasks.find(taskId);
    const line = task && (await this.lines.findByStation(task.stationId));

    if (!task || !line) {
      throw new UnknownTaskError(taskId.value);
    }

    const blockedByTasks = await ProposalRequests.openTasksAmong(
      PULL_REQUEST,
      { tasks: this.tasks, lines: this.lines },
      { workspaceId: task.workspaceId, teamId: line.teamId },
      [task.id],
    );
    const placement = ProposalPlacement.of({
      lineId: line.id,
      stationId: line.stationAt(stationId) ? stationId : task.stationId,
    });
    const set = await this.setOf(task);
    const already = set.proposals.find(
      ({ proposal }) => proposal.isOpen && proposal.title.equals(rest.title),
    );

    if (already) {
      return already.number;
    }

    set.assertProposableBy(task, runId);

    const proposed = await this.saved(task, set, (current) =>
      current.propose({
        by: task,
        runId,
        placement,
        title: rest.title,
        description: TaskDescription.of(
          `The rest of “${task.title.value}”, which ${rest.pullRequest} did only part of.`,
        ),
        base: null,
        blockedByTasks,
        at: this.clock.now(),
      }),
    );

    return proposed.nextNumber - 1;
  }

  private async saved(
    task: Task,
    set: TaskProposalSet,
    propose: (current: TaskProposalSet) => TaskProposalSet,
  ): Promise<TaskProposalSet> {
    const save = async (current: TaskProposalSet) => {
      const next = propose(current);
      await this.proposalSets.save(next);
      return next;
    };

    return save(set).catch(async (error: unknown) => {
      if (error instanceof TaskProposalVersionConflictError) {
        return save(await this.setOf(task));
      }
      throw error;
    });
  }

  private async setOf(task: Task): Promise<TaskProposalSet> {
    return (
      (await this.proposalSets.find(task.id)) ??
      TaskProposalSet.start({ taskId: task.id, workspaceId: task.workspaceId })
    );
  }
}
