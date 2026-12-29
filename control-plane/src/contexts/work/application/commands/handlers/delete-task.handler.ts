import { rethrowAsApplicationError } from '@shared-kernel/application/errors/rethrow-as-application-error';
import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import type { CommandHandlerPort } from '@shared-kernel/application/ports/command-handler.port';
import type { TransactionPort } from '@shared-kernel/application/ports/transaction.port';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import type { DeleteTaskCommand } from '@work/application/commands/delete-task.command';
import type { LineLoader } from '@work/application/services/line-loader.service';
import { UnknownTaskError } from '@work/domain/exceptions/unknown-task.error';
import type { TaskRepository } from '@work/domain/repositories/task.repository';
import { AgentEffects } from '@work/domain/services/agent-effects';

export class DeleteTaskHandler implements CommandHandlerPort<
  DeleteTaskCommand,
  void
> {
  constructor(
    private readonly tasks: TaskRepository,
    private readonly lines: LineLoader,
    private readonly transaction: TransactionPort,
    private readonly clock: ClockPort,
  ) {}

  async execute(command: DeleteTaskCommand): Promise<void> {
    try {
      await this.transaction.inTransaction(async () => {
        const unknown = () => new UnknownTaskError(command.taskId);
        const found = await this.tasks.find(TaskId.of(command.taskId));

        if (!found) {
          throw unknown();
        }

        const line = await this.lines.atStation(
          command.teamId,
          found.stationId,
          command.viewerId,
          unknown,
        );

        if (command.onlyWithoutAgent) {
          AgentEffects.assertNoneOnLeaving(
            found,
            await this.tasks.linkedTo(found.workspaceId, found.id),
            null,
          );
        }

        await this.tasks.remove(
          found.deleted(line, this.clock.now(), UserId.of(command.viewerId)),
        );
      });
    } catch (error) {
      rethrowAsApplicationError(error);
    }
  }
}
