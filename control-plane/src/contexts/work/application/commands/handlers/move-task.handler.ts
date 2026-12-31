import { rethrowAsApplicationError } from '@shared-kernel/application/errors/rethrow-as-application-error';
import type { CommandHandlerPort } from '@shared-kernel/application/ports/command-handler.port';
import type { TransactionPort } from '@shared-kernel/application/ports/transaction.port';
import { nonEmpty } from '@shared-kernel/domain/non-empty';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import type { MoveTaskCommand } from '@work/application/commands/move-task.command';
import type { HandMoving } from '@work/application/services/hand-moving.service';
import type { LineLoader } from '@work/application/services/line-loader.service';
import { UnknownStationError } from '@work/domain/exceptions/unknown-station.error';
import { UnknownTaskError } from '@work/domain/exceptions/unknown-task.error';
import type { TaskRepository } from '@work/domain/repositories/task.repository';
import { AgentEffects } from '@work/domain/services/agent-effects';
import { TaskRevision } from '@work/domain/value-objects/task-revision.vo';

export class MoveTaskHandler implements CommandHandlerPort<
  MoveTaskCommand,
  void
> {
  constructor(
    private readonly tasks: TaskRepository,
    private readonly lines: LineLoader,
    private readonly transaction: TransactionPort,
    private readonly moving: HandMoving,
  ) {}

  async execute(command: MoveTaskCommand): Promise<void> {
    try {
      return await this.move(command);
    } catch (error) {
      rethrowAsApplicationError(error);
    }
  }

  private async move(command: MoveTaskCommand): Promise<void> {
    const stationId = StationId.of(command.stationId);

    await this.transaction.inTransaction(async () => {
      const line = await this.lines.onTeam(
        command.teamId,
        command.lineId,
        command.viewerId,
      );

      const found = await this.tasks.find(TaskId.of(command.taskId));

      if (!found || !line.stationAt(found.stationId)) {
        throw new UnknownTaskError(command.taskId);
      }

      const task = found.assertRevision(
        TaskRevision.of(command.expectedRevision),
      );

      const station = line.stationAt(stationId);

      if (!station) {
        throw new UnknownStationError(command.stationId);
      }

      if (command.onlyWithoutAgent) {
        AgentEffects.assertNoneOnLeaving(
          task,
          await this.tasks.linkedTo(task.workspaceId, task.id),
          station,
        );
      }

      await this.tasks.save(
        await this.moving.moved(
          task,
          line,
          station,
          { mover: UserId.of(command.viewerId), reason: command.reason },
          nonEmpty(command.afterTaskId) ? TaskId.of(command.afterTaskId) : null,
        ),
      );
    });
  }
}
