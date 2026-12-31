import type {
  LeasedRun,
  NamedStationContext,
  ReasonedStep,
  RememberedRun,
  RememberedTask,
  TaskNote,
  TaughtAnswer,
  WorkPort,
} from '@memory/application/ports/work.port';
import { MEMORY_FOLDER } from '@memory/domain/services/memory-folder';
import type { RunContext } from '@memory/domain/value-objects/run-context';
import { nonEmpty } from '@shared-kernel/domain/non-empty';
import { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import type { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import type { RunnerId } from '@shared-kernel/domain/value-objects/runner-id.vo';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import type { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import type {
  TaskLesson,
  TaskLessonsPort,
} from '@work/application/ports/task-lessons.port';
import type {
  RunLocation,
  WorkRunLookupPort,
} from '@work/application/ports/work-run-lookup.port';
import type { WorkTaskLookupPort } from '@work/application/ports/work-task-lookup.port';

const contextAt = (at: RunLocation): NamedStationContext => ({
  teamId: at.teamId,
  lineId: LineId.of(at.lineId),
  lineName: at.lineName,
  stationId: StationId.of(at.stationId),
  stationName: at.stationName,
  repositories: at.repositories,
});

const MEMORY_FILES = { folder: MEMORY_FOLDER, extension: '.md' };

export class Work implements WorkPort {
  constructor(
    private readonly work: WorkRunLookupPort,
    private readonly tasks: WorkTaskLookupPort,
    private readonly lessons: TaskLessonsPort,
  ) {}

  async run(runId: RunId): Promise<RememberedRun | null> {
    const run = await this.work.run(runId);

    return (
      run && {
        id: run.id,
        workspaceId: run.workspaceId,
        taskId: run.taskId,
        briefed: run.briefedWith.briefed.map((each) => each.id),
        omitted: run.briefedWith.omitted.map((each) => each.id),
        trial: run.trial,
        startedAt: run.startedAt,
      }
    );
  }

  async leasedBy(runId: RunId, runner: RunnerId): Promise<LeasedRun | null> {
    const leased = await this.work.leasedBy(runId, runner);

    return (
      leased && {
        id: leased.id,
        workspaceId: leased.workspaceId,
        teamId: leased.teamId,
        taskId: leased.taskId,
        asOf: leased.asOf,
        isolated: leased.isolated,
        trial: leased.trial,
        plannedMemories: leased.plannedMemories,
        lineId: leased.lineId === null ? null : LineId.of(leased.lineId),
        stationId:
          leased.stationId === null ? null : StationId.of(leased.stationId),
        repositories: leased.repositories,
      }
    );
  }

  async workedFor(runId: RunId): Promise<RunContext | null> {
    const runContext = await this.work.workedFor(runId);

    return (
      runContext && {
        teamId: runContext.teamId,
        lineId:
          runContext.lineId === null ? null : LineId.of(runContext.lineId),
        stationId:
          runContext.stationId === null
            ? null
            : StationId.of(runContext.stationId),
        repositories: runContext.repositories,
      }
    );
  }

  memoryFilesRead(runId: RunId): Promise<readonly string[] | null> {
    return this.work.filesReadUnder(runId, MEMORY_FILES);
  }

  async stationContextOf(runId: RunId): Promise<NamedStationContext | null> {
    const runContext = await this.work.locationOf(runId);

    return runContext && contextAt(runContext);
  }

  async task(taskId: TaskId): Promise<RememberedTask | null> {
    const task = await this.tasks.task(taskId);

    return (
      task && {
        id: task.id,
        workspaceId: task.workspaceId,
        teamId: task.teamId,
        fromOutside: task.fromOutside,
      }
    );
  }

  async reasoning(runId: RunId): Promise<readonly ReasonedStep[] | null> {
    const reasoning = await this.work.reasoning(runId, null);

    return (
      reasoning?.steps.map((each) => ({
        index: each.index,
        kind: each.kind,
        text: each.text,
      })) ?? null
    );
  }

  async notesOf(taskId: TaskId): Promise<readonly TaskNote[] | null> {
    const notes = await this.tasks.notesOf(taskId);

    return (
      notes?.map((each) => ({
        position: each.position,
        by: each.by,
        author: nonEmpty(each.author) ? UserId.of(each.author) : null,
        text: each.text,
      })) ?? null
    );
  }

  async taughtTo(
    runId: RunId,
    answer: string,
  ): Promise<
    TaughtAnswer | Extract<TaskLesson, { readonly kind: 'refused' }> | null
  > {
    const lesson = await this.lessons.taughtTo(runId, answer);

    return lesson?.kind === 'taught'
      ? {
          kind: 'taught',
          taskId: lesson.taskId,
          workspaceId: lesson.workspaceId,
          note: lesson.note,
          runContext: contextAt(lesson.at),
        }
      : lesson;
  }

  async harnessOf(runId: RunId): Promise<string | null> {
    return (await this.work.run(runId))?.harness ?? null;
  }
}
