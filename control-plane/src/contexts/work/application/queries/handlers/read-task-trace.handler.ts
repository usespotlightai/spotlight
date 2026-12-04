import type { RunConnectionsPort } from '@runs/application/ports/run-connections.port';
import type { RunJournalReadingsPort } from '@runs/application/ports/run-journal-readings.port';
import { rethrowAsApplicationError } from '@shared-kernel/application/errors/rethrow-as-application-error';
import type { QueryHandlerPort } from '@shared-kernel/application/ports/query-handler.port';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import type { TaskTraceDto } from '@work/application/dto/task-trace.dto';
import { labelledRun } from '@work/application/mappers/labelled-run.mapper';
import { TaskTraceMapper } from '@work/application/mappers/task-trace.mapper';
import type { RunJournalReaderPort } from '@work/application/ports/run-journal-reader.port';
import type { RunReaderPort } from '@work/application/ports/run-reader.port';
import type { ReadTaskTraceQuery } from '@work/application/queries/read-task-trace.query';
import type { RunAccess } from '@work/application/services/run-access.service';

export class ReadTaskTraceHandler implements QueryHandlerPort<
  ReadTaskTraceQuery,
  TaskTraceDto | null
> {
  constructor(
    private readonly runs: RunReaderPort,
    private readonly journals: RunJournalReaderPort,
    private readonly connections: RunConnectionsPort,
    private readonly readings: RunJournalReadingsPort,
    private readonly access: RunAccess,
  ) {}

  async execute(query: ReadTaskTraceQuery): Promise<TaskTraceDto | null> {
    try {
      const taskId = TaskId.of(query.taskId);
      const viewerId = UserId.of(query.viewerId);

      const [runs, journals] = await Promise.all([
        this.runs.listForTask(taskId),
        this.journalsShownTo(taskId, viewerId),
      ]);

      if (journals === null) {
        return null;
      }

      const found = runs?.found ?? [];

      const errors = await this.connections.errorsIn(
        found.map((run) => run.id),
      );

      return TaskTraceMapper.toDto(
        this.readings.traceOf(found.map(labelledRun), journals, errors),
      );
    } catch (error) {
      rethrowAsApplicationError(error);
    }
  }

  private async journalsShownTo(taskId: TaskId, viewerId: UserId) {
    return this.access.shownInWorkspace(
      await this.journals.listForTask(taskId),
      viewerId,
    );
  }
}
