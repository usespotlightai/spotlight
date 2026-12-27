import type { RunFactsPort } from '@runs/application/ports/run-facts.port';
import type { RunJournalReadingsPort } from '@runs/application/ports/run-journal-readings.port';
import { firstOf } from '@shared-kernel/domain/item-at';
import type { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import type { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import type { LineMapsPort } from '@work/application/ports/line-maps.port';
import type { RunJournalReaderPort } from '@work/application/ports/run-journal-reader.port';
import type {
  AgentRun,
  TaskHistoryPort,
} from '@work/application/ports/task-history.port';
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
    private readonly lines: LineMapsPort,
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

    const onLines = await Promise.all(
      runs.map((run) =>
        this.onItsLine(run, facts.get(run.runId.value)?.line ?? null),
      ),
    );

    return onLines.map((run) => {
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

  async runBefore(taskId: TaskId, at: Date): Promise<AgentRun | null> {
    const run = await this.history.agentRunBefore(taskId, at);

    if (!run || run.lineId) {
      return run;
    }

    const fact = firstOf(await this.facts.of([run.runId]));

    return this.onItsLine(run, fact?.line ?? null);
  }

  // A run whose station is deleted stays with the line it was ordered with, while that line is there.
  private async onItsLine(
    run: AgentRun,
    orderedWith: LineId | null,
  ): Promise<AgentRun> {
    return !run.lineId && orderedWith && (await this.lines.find(orderedWith))
      ? { ...run, lineId: orderedWith }
      : run;
  }
}
