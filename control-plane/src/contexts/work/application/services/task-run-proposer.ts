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
import { PROPOSE_TASK } from '@work/domain/value-objects/built-in-tools';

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
    const propose = async (
      current: TaskProposalSet,
    ): Promise<TaskProposalSet> => {
      const next = current.propose({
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
      });
      await this.proposalSets.save(next);
      return next;
    };
    const proposed = await propose(set).catch(async (error: unknown) => {
      if (error instanceof TaskProposalVersionConflictError) {
        return propose(await this.setOf(task));
      }
      throw error;
    });

    return {
      ...ProposalList.answered(proposed.proposals, request.replaces),
      blockedByTasks,
      next: 'A person decides whether to create it. Carry on and hand over as usual, and do not wait for it.',
    };
  }

  private async setOf(task: Task): Promise<TaskProposalSet> {
    return (
      (await this.proposalSets.find(task.id)) ??
      TaskProposalSet.start({ taskId: task.id, workspaceId: task.workspaceId })
    );
  }
}
