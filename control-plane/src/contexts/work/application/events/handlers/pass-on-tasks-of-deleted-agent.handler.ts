import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import type { TransactionPort } from '@shared-kernel/application/ports/transaction.port';
import { eachOnItsOwn } from '@shared-kernel/application/services/each-on-its-own';
import { onTheLatest } from '@shared-kernel/application/services/on-the-latest';
import type { AgentId } from '@shared-kernel/domain/value-objects/agent-id.vo';
import type { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import type { FollowedTasksReaderPort } from '@work/application/ports/followed-tasks-reader.port';
import type { LineMapsPort } from '@work/application/ports/line-maps.port';
import type { LineAgents } from '@work/application/services/line-agents.service';
import { TaskVersionConflictError } from '@work/domain/exceptions/task-version-conflict.error';
import type { TaskRepository } from '@work/domain/repositories/task.repository';

/** The open tasks of a deleted agent go to the default agent of their line, or to people. */
export class PassOnTasksOfDeletedAgent {
  constructor(
    private readonly followed: FollowedTasksReaderPort,
    private readonly tasks: Pick<TaskRepository, 'find' | 'save'>,
    private readonly lines: Pick<LineMapsPort, 'findByStation'>,
    private readonly lineAgents: Pick<LineAgents, 'defaultOf'>,
    private readonly transaction: TransactionPort,
    private readonly clock: ClockPort,
  ) {}

  async passOn(agent: AgentId): Promise<void> {
    await eachOnItsOwn(
      await this.followed.openOf(agent),
      ({ id }) =>
        onTheLatest(
          (error) => error instanceof TaskVersionConflictError,
          () => this.passedOn(id, agent),
        ),
      'Could not pass on some tasks of a deleted agent',
    );
  }

  private passedOn(id: TaskId, agent: AgentId): Promise<void> {
    return this.transaction.inTransaction(async () => {
      const task = await this.tasks.find(id);

      if (!task?.follower?.id.equals(agent)) {
        return;
      }

      const line = await this.lines.findByStation(task.stationId);
      const next = line && (await this.lineAgents.defaultOf(line));

      await this.tasks.save(task.leftByDeletedAgent(next, this.clock.now()));
    });
  }
}
