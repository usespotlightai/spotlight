import type { SentBackRunsPort } from '@insights/application/ports/sent-back-runs.port';
import type { SentBackRun } from '@insights/domain/services/send-back-correction';
import type { TaskAction } from '@insights/domain/value-objects/task-action.vo';
import type { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import type { SentBackRunsPort as WorkSentBackRunsPort } from '@work/application/ports/sent-back-runs.port';

export class WorkSentBackRuns implements SentBackRunsPort {
  constructor(private readonly work: WorkSentBackRunsPort) {}

  async byMessage(
    taskId: TaskId,
    { stationId, by, at }: TaskAction,
  ): Promise<SentBackRun | null> {
    const run = await this.work.byMessage({ taskId, stationId, by, at });

    return run
      ? { runId: run.runId, mayBeAnother: run.maySendBackAnother }
      : null;
  }
}
