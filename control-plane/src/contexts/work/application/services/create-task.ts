import type { TransactionPort } from '@shared-kernel/application/ports/transaction.port';
import type { TaskDispatching } from '@work/application/services/dispatch-task.service';
import type { FilesLoader } from '@work/application/services/files-loader.service';
import { handedToRun } from '@work/application/services/handed-to-run';
import type { LineAgents } from '@work/application/services/line-agents.service';
import type { Task } from '@work/domain/aggregates/task.aggregate';
import type { GoalRepository } from '@work/domain/repositories/goal.repository';
import type { TaskRepository } from '@work/domain/repositories/task.repository';
import type { LineMap } from '@work/domain/value-objects/line-map.vo';

export class CreateTask {
  constructor(
    private readonly tasks: TaskRepository,
    private readonly dispatch: TaskDispatching,
    private readonly transaction: TransactionPort,
    private readonly files: FilesLoader,
    private readonly goals: Pick<GoalRepository, 'noteTask'>,
    private readonly lineAgents: Pick<LineAgents, 'lookAfter'>,
  ) {}

  async create(input: { task: Task; line: LineMap }): Promise<Task> {
    return this.transaction.inTransaction(async () => {
      const handed = await handedToRun(
        this.dispatch,
        await this.lineAgents.lookAfter(input.task, input.line),
        input.line,
      );

      await this.tasks.add(handed);
      await this.files.takenIn(handed.workspaceId, handed.attachments);

      if (handed.goal) {
        await this.goals.noteTask(handed.goal, handed.id);
      }

      return handed;
    });
  }
}
