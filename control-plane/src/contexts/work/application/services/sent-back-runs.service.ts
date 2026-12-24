import type { SentBackNotesPort } from '@work/application/ports/sent-back-notes.port';
import type {
  SentBackBy,
  SentBackRun,
  SentBackRunsPort,
} from '@work/application/ports/sent-back-runs.port';
import type { TaskLineRunsPort } from '@work/application/ports/task-line-runs.port';
import { runSentBackAt } from '@work/domain/services/run-sent-back';

export class SentBackRuns implements SentBackRunsPort {
  constructor(
    private readonly notes: SentBackNotesPort,
    private readonly runs: TaskLineRunsPort,
  ) {}

  async byMessage(sentBack: SentBackBy): Promise<SentBackRun | null> {
    if (!(await this.notes.sentByMessage(sentBack))) {
      return null;
    }

    const { taskId, stationId, at } = sentBack;
    const run = runSentBackAt(await this.runs.endedAt(taskId, stationId), at);

    // A run that finishes its task leaves a note, and only a finished task is sent back by a message to a run of it.
    return run
      ? {
          runId: run.runId,
          maySendBackAnother: await this.notes.leftANote(taskId, run.runId, at),
        }
      : null;
  }
}
