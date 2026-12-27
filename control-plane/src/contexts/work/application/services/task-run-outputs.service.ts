import type {
  RunFacts,
  RunFactsPort,
} from '@runs/application/ports/run-facts.port';
import type { RunJournalReadingsPort } from '@runs/application/ports/run-journal-readings.port';
import { firstOf } from '@shared-kernel/domain/item-at';
import type { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import type { RunJournalReaderPort } from '@work/application/ports/run-journal-reader.port';
import type { StoredLinesPort } from '@work/application/ports/stored-lines.port';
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
    private readonly lines: StoredLinesPort,
  ) {}

  async ofTask(taskId: TaskId): Promise<TaskRunOutput[]> {
    const runs = await this.history.agentRuns(taskId);

    if (runs.length === 0) {
      return [];
    }

    const known = await this.facts.of(runs.map((each) => each.runId));
    const facts = new Map(known.map((each) => [each.runId.value, each]));
    const writes = await this.history.pullRequestWrites(taskId);
    const changes = new Map(
      (await this.journals.changesOfTask(taskId)).map((each) => [
        each.runId,
        this.readings.workingCopyPathsIn(each),
      ]),
    );

    const onLines = await this.onTheirLines(runs, known);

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

    return (
      firstOf(
        await this.onTheirLines([run], await this.facts.of([run.runId])),
      ) ?? run
    );
  }

  // A run whose station is deleted stays with the line it was ordered with, while that line is there.
  private async onTheirLines(
    runs: readonly AgentRun[],
    facts: readonly RunFacts[],
  ): Promise<readonly AgentRun[]> {
    const lineOf = new Map(
      facts.flatMap((each) =>
        each.line ? [[each.runId.value, each.line] as const] : [],
      ),
    );
    const asked = new Map(
      runs.flatMap((run) => {
        const line = run.lineId ? undefined : lineOf.get(run.runId.value);

        return line ? [[line.value, line] as const] : [];
      }),
    );
    const there = new Set(
      asked.size === 0
        ? []
        : (await this.lines.among([...asked.values()])).map(
            (each) => each.value,
          ),
    );

    return runs.map((run) => {
      const line = lineOf.get(run.runId.value);

      return !run.lineId && line && there.has(line.value)
        ? { ...run, lineId: line }
        : run;
    });
  }
}
