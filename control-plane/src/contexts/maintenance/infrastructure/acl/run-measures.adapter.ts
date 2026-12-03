import type {
  RunMeasure,
  RunMeasuresPort,
} from '@maintenance/application/ports/run-measures.port';
import type { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import type { TaskRunTrailsPort } from '@work/application/ports/task-run-trails.port';

type RunUsageFacts =
  Awaited<ReturnType<TaskRunTrailsPort['usagesOf']>> extends ReadonlyMap<
    string,
    infer Facts
  >
    ? Facts
    : never;

const measureOf = (facts: RunUsageFacts): RunMeasure =>
  facts.known
    ? {
        context:
          facts.contextTokens !== null && facts.contextWindow !== null
            ? { tokens: facts.contextTokens, window: facts.contextWindow }
            : null,
        cost: facts.totalCost && { ...facts.totalCost },
      }
    : { context: null, cost: null };

export class RunMeasures implements RunMeasuresPort {
  constructor(private readonly runs: TaskRunTrailsPort) {}

  async of(runIds: readonly RunId[]): Promise<ReadonlyMap<string, RunMeasure>> {
    const facts = await this.runs.usagesOf(runIds);

    return new Map(
      [...facts.entries()].map(([runId, each]) => [runId, measureOf(each)]),
    );
  }
}
