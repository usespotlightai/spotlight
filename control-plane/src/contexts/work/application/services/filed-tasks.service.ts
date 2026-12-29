import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import type { IdGeneratorPort } from '@shared-kernel/application/ports/id-generator.port';
import type { TransactionPort } from '@shared-kernel/application/ports/transaction.port';
import { onTheLatest } from '@shared-kernel/application/services/on-the-latest';
import { AgentCommand } from '@shared-kernel/domain/value-objects/agent-command.vo';
import type { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import type {
  FiledTask,
  FiledTasksPort,
} from '@work/application/ports/filed-tasks.port';
import type { LineMapsPort } from '@work/application/ports/line-maps.port';
import type { TaskPlacementsPort } from '@work/application/ports/task-placements.port';
import type { CreateTask } from '@work/application/services/create-task';
import { Task } from '@work/domain/aggregates/task.aggregate';
import { TaskVersionConflictError } from '@work/domain/exceptions/task-version-conflict.error';
import { UnknownLineError } from '@work/domain/exceptions/unknown-line.error';
import type { TaskRepository } from '@work/domain/repositories/task.repository';
import { Placement } from '@work/domain/services/placement';
import { TaskDescription } from '@work/domain/value-objects/task-description.vo';
import { TaskNoteBody } from '@work/domain/value-objects/task-note-body.vo';
import { TaskTitle } from '@work/domain/value-objects/task-title.vo';
import { Voice } from '@work/domain/value-objects/voice.vo';

export class FiledTasks implements FiledTasksPort {
  constructor(
    private readonly lines: LineMapsPort,
    private readonly placements: TaskPlacementsPort,
    private readonly tasks: TaskRepository,
    private readonly creating: CreateTask,
    private readonly ids: IdGeneratorPort,
    private readonly clock: ClockPort,
    private readonly transaction: TransactionPort,
  ) {}

  async file(filed: FiledTask): Promise<TaskId> {
    const line = await this.lines.find(filed.lineId);

    if (!line) {
      throw new UnknownLineError(filed.lineId.value);
    }

    const placed = await this.placements.placementsAt(filed.stationId);
    const created = await this.creating.create({
      task: Task.add({
        line,
        at: filed.stationId,
        title: TaskTitle.of(filed.title),
        description: TaskDescription.of(filed.description),
        rank: Placement.entering(
          'opened',
          placed.map((each) => each.rank),
        ),
        createdBy: filed.filedBy,
        filedByMaintenance: true,
        agentCommands: filed.agentCommands.map((each) => AgentCommand.of(each)),
        now: this.clock.now(),
        newId: () => this.ids.generate(),
      }),
      line,
    });

    return created.id;
  }

  // The task as it is by then: what its run or a person wrote in between takes nothing from the note.
  async note(taskId: TaskId, text: string): Promise<boolean> {
    return onTheLatest(
      (error) => error instanceof TaskVersionConflictError,
      () => this.noted(taskId, text),
    );
  }

  private noted(taskId: TaskId, text: string): Promise<boolean> {
    return this.transaction.inTransaction(async () => {
      const task = await this.tasks.find(taskId);
      const line = task && (await this.lines.findByStation(task.stationId));

      if (!task || !line) {
        return false;
      }

      await this.tasks.save(
        task.notedByStation({
          line,
          body: TaskNoteBody.of(text),
          at: this.clock.now(),
          voice: Voice.station(),
        }),
      );

      return true;
    });
  }
}
