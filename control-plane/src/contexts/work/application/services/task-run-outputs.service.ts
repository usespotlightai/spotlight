import type { RunFactsPort } from '@runs/application/ports/run-facts.port';
import type { RunJournalReadingsPort } from '@runs/application/ports/run-journal-readings.port';
import type { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import type { RunJournalReaderPort } from '@work/application/ports/run-journal-reader.port';
import type { TaskHistoryPort } from '@work/application/ports/task-history.port';
import type {
  TaskRunOutput,
  TaskRunOutputsPort,
} from '@work/application/ports/task-run-outputs.port';

export class TaskRunOutputs implements TaskRunOutputsPort {
  constructor(
    private readonly history: TaskHistoryPort,
    private readonly facts: RunFactsPort,
    private readonly journals: RunJournalReaderPort,
    private readonly readings: RunJournalReadingsPort,
  ) {}

  async ofTask(taskId: TaskId): Promise<TaskRunOutput[]> {
    const runs = await this.history.agentRuns(taskId);

    if (runs.length === 0) {
      return [];
    }

    const facts = new Map(
      (await this.facts.of(runs.map((each) => each.runId))).map((each) => [
        each.runId.value,
        each,
      ]),
    );
    const writes = await this.history.pullRequestWrites(taskId);
    const changes = new Map(
      (await this.journals.changesOfTask(taskId)).map((each) => [
        each.runId,
        this.readings.workingCopyPathsIn(each),
      ]),
    );

    return runs.map((run) => {
      const fact = facts.get(run.runId.value);
      const started = fact?.startedFrom?.checkouts ?? [];

      return {
        ...run,
        heads: (fact?.endHeads ?? []).map((head) => ({
          folder: head.path,
          started:
            started.find((each) => each.path === head.path)?.commit ?? null,
          ended: head.commit,
        })),
        changed: changes.get(run.runId.value) ?? [],
        pullRequestWrites: writes
          .filter((each) => each.runId.equals(run.runId))
          .map((each) => ({ repository: each.repository, at: each.at })),
      };
    });
  }
}
