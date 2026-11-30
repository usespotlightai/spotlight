import type { SandboxRetirementPort } from '@runners/application/ports/sandbox-retirement.port';
import { rethrowAsApplicationError } from '@shared-kernel/application/errors/rethrow-as-application-error';
import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import type { CommandHandlerPort } from '@shared-kernel/application/ports/command-handler.port';
import type { TransactionPort } from '@shared-kernel/application/ports/transaction.port';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import type { StartTaskOverCommand } from '@work/application/commands/start-task-over.command';
import type { TaskDispatching } from '@work/application/services/dispatch-task.service';
import { handedToRun } from '@work/application/services/handed-to-run';
import type { LineLoader } from '@work/application/services/line-loader.service';
import { WorkRequesters } from '@work/application/services/work-requesters';
import { UnknownTaskError } from '@work/domain/exceptions/unknown-task.error';
import type { TaskRepository } from '@work/domain/repositories/task.repository';
import { TaskNoteBody } from '@work/domain/value-objects/task-note-body.vo';
import { Voice } from '@work/domain/value-objects/voice.vo';

export class StartTaskOverHandler implements CommandHandlerPort<
  StartTaskOverCommand,
  void
> {
  constructor(
    private readonly tasks: TaskRepository,
    private readonly lines: LineLoader,
    private readonly dispatch: TaskDispatching,
    private readonly transaction: TransactionPort,
    private readonly clock: ClockPort,
    private readonly sandboxes: SandboxRetirementPort,
  ) {}

  async execute(command: StartTaskOverCommand): Promise<void> {
    try {
      await this.transaction.inTransaction(() => this.startOver(command));
    } catch (error) {
      rethrowAsApplicationError(error);
    }
  }

  private async startOver(command: StartTaskOverCommand): Promise<void> {
    const task = await this.tasks.find(TaskId.of(command.taskId));

    if (!task) {
      throw new UnknownTaskError(command.taskId);
    }

    const line = await this.lines.atStation(
      command.teamId,
      task.stationId,
      command.viewerId,
      () => new UnknownTaskError(command.taskId),
    );
    const station = line.stationAt(task.stationId);

    if (!station) {
      throw new UnknownTaskError(command.taskId);
    }

    const started = task.startOver(line, {
      line,
      body: TaskNoteBody.startedOver(station.name),
      at: this.clock.now(),
      voice: Voice.station(),
    });

    // The task's open sandbox would take its next run, in the image it was opened with.
    await this.sandboxes.retire(
      task.workspaceId.value,
      WorkRequesters.taskWorkingCopyKey(task.id),
    );
    await this.tasks.save(await handedToRun(this.dispatch, started, line));
  }
}
