import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import type { TransactionPort } from '@shared-kernel/application/ports/transaction.port';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import type { LineMapsPort } from '@work/application/ports/line-maps.port';
import type { TaskLookupReaderPort } from '@work/application/ports/task-lookup-reader.port';
import type { WorkAccess } from '@work/application/services/work-access.service';
import { TaskProposalSet } from '@work/domain/aggregates/task-proposal-set.aggregate';
import { TaskProposalVersionConflictError } from '@work/domain/exceptions/task-proposal-version-conflict.error';
import { UnknownTaskError } from '@work/domain/exceptions/unknown-task.error';
import type { TaskProposalSetRepository } from '@work/domain/repositories/task-proposal-set.repository';

export interface TaskProposalDecision {
  readonly teamId: string;
  readonly taskId: string;
  readonly number: number;
  readonly userId: string;
}

export interface Decided {
  readonly by: UserId;
  readonly at: Date;
}

export type Decide = (
  set: TaskProposalSet,
  decided: Decided,
) => TaskProposalSet;

export class TaskProposalDecisions {
  constructor(
    private readonly proposalSets: TaskProposalSetRepository,
    private readonly tasks: TaskLookupReaderPort,
    private readonly lines: Pick<LineMapsPort, 'findByStation'>,
    private readonly access: WorkAccess,
    private readonly transaction: TransactionPort,
    private readonly clock: ClockPort,
  ) {}

  async decide(decision: TaskProposalDecision, decide: Decide): Promise<void> {
    const teamId = TeamId.of(decision.teamId);
    const by = UserId.of(decision.userId);

    (await this.access.standingOn(teamId, by)).assertActsOnTasks(
      () => new UnknownTaskError(decision.taskId),
    );

    const decided = () =>
      this.transaction.inTransaction(async () => {
        const taskId = TaskId.of(decision.taskId);
        const task = await this.tasks.find(taskId);
        const line = task
          ? await this.lines.findByStation(task.stationId)
          : null;

        if (!task || !line?.teamId.equals(teamId)) {
          throw new UnknownTaskError(decision.taskId);
        }

        const set =
          (await this.proposalSets.find(taskId)) ??
          TaskProposalSet.start({ taskId, workspaceId: task.workspaceId });

        await this.proposalSets.save(decide(set, { by, at: this.clock.now() }));
      });

    await decided().catch((error: unknown) => {
      if (error instanceof TaskProposalVersionConflictError) {
        return decided();
      }
      throw error;
    });
  }
}
