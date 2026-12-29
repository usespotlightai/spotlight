import type { RepositorySettingsPort } from '@github/application/ports/repository-settings.port';
import { rethrowAsApplicationError } from '@shared-kernel/application/errors/rethrow-as-application-error';
import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import type { CommandHandlerPort } from '@shared-kernel/application/ports/command-handler.port';
import type { IdGeneratorPort } from '@shared-kernel/application/ports/id-generator.port';
import type { TransactionPort } from '@shared-kernel/application/ports/transaction.port';
import { nonEmpty } from '@shared-kernel/domain/non-empty';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import type { AddTaskCommand } from '@work/application/commands/add-task.command';
import type { TaskPlacementsPort } from '@work/application/ports/task-placements.port';
import type { CreateTask } from '@work/application/services/create-task';
import type { FilesLoader } from '@work/application/services/files-loader.service';
import type { LineLoader } from '@work/application/services/line-loader.service';
import { requestedBase } from '@work/application/services/requested-base';
import type { SeenBlockers } from '@work/application/services/seen-blockers';
import { Task } from '@work/domain/aggregates/task.aggregate';
import { TaskAlreadyAddedError } from '@work/domain/exceptions/task-already-added.error';
import type { TaskRepository } from '@work/domain/repositories/task.repository';
import { AgentEffects } from '@work/domain/services/agent-effects';
import { Blocking } from '@work/domain/services/blocking';
import { Placement } from '@work/domain/services/placement';
import { Branch } from '@work/domain/value-objects/branch.vo';
import { TaskDescription } from '@work/domain/value-objects/task-description.vo';
import { TaskTitle } from '@work/domain/value-objects/task-title.vo';

export class AddTaskHandler implements CommandHandlerPort<
  AddTaskCommand,
  string
> {
  constructor(
    private readonly tasks: Pick<TaskRepository, 'find'>,
    private readonly placements: TaskPlacementsPort,
    private readonly lines: LineLoader,
    private readonly ids: IdGeneratorPort,
    private readonly clock: ClockPort,
    private readonly createTask: CreateTask,
    private readonly files: FilesLoader,
    private readonly settings: Pick<
      RepositorySettingsPort,
      'defaultBranchNameOf'
    >,
    private readonly blockers: SeenBlockers,
    private readonly transaction: TransactionPort,
  ) {}

  async execute(command: AddTaskCommand): Promise<string> {
    try {
      return await this.addTask(command);
    } catch (error) {
      rethrowAsApplicationError(error);
    }
  }

  private async addTask(command: AddTaskCommand): Promise<string> {
    const stationId = StationId.of(command.stationId);
    const createdBy = UserId.of(command.createdBy);

    const line = await this.lines.onTeam(
      command.teamId,
      command.lineId,
      createdBy.value,
    );
    const id = command.taskId === null ? undefined : TaskId.of(command.taskId);

    if (id && (await this.tasks.find(id))) {
      throw new TaskAlreadyAddedError(id);
    }

    if (command.onlyWithoutAgent) {
      AgentEffects.assertNoneOnAdding(line.stationAt(stationId));
    }

    const attachments = await this.files.handedOver(
      line.workspaceId,
      command.attachments,
    );
    const base = await requestedBase(
      this.settings,
      line,
      command.base !== null && command.base.trim() !== ''
        ? Branch.of(command.base.trim())
        : null,
    );

    const add = async (): Promise<string> => {
      const blockedBy = Blocking.forNewTask(
        line.workspaceId,
        await this.blockers.named(command.blockedBy, createdBy),
      );
      const placed = await this.placements.placementsAt(
        Task.opensAt(line, stationId, blockedBy),
      );
      const added = Task.add({
        line,
        at: stationId,
        title: TaskTitle.of(command.title),
        description: nonEmpty(command.description)
          ? TaskDescription.of(command.description)
          : null,
        attachments,
        rank: Placement.entering(
          'opened',
          placed.map((each) => each.rank),
        ),
        createdBy,
        base,
        blockedBy,
        id,
        now: this.clock.now(),
        newId: () => this.ids.generate(),
      });
      const created = await this.createTask.create({ task: added, line });

      return created.id.value;
    };

    return command.blockedBy.length === 0
      ? add()
      : this.transaction.inTransaction(add);
  }
}
