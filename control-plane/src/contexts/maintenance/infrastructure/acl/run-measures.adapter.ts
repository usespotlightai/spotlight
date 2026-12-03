import type {
  RunMeasure,
  RunMeasuresPort,
} from '@maintenance/application/ports/run-measures.port';
import type { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import type {
  RunMeasures as MeasuredRun,
  TaskRunTrailsPort,
} from '@work/application/ports/task-run-trails.port';

const measureOf = (run: MeasuredRun): RunMeasure => ({
  context:
    run.contextOverflowed ||
    (run.contextTokens !== null && run.contextWindow !== null)
      ? {
          tokens: run.contextTokens,
          window: run.contextWindow,
          overflowed: run.contextOverflowed,
        }
      : null,
  cost: run.cost && { ...run.cost },
});

export class RunMeasures implements RunMeasuresPort {
  constructor(private readonly runs: TaskRunTrailsPort) {}

  async of(runIds: readonly RunId[]): Promise<ReadonlyMap<string, RunMeasure>> {
    const measured = await this.runs.measuresOf(runIds);

    return new Map(
      [...measured.entries()].map(([runId, each]) => [runId, measureOf(each)]),
    );
  }
}
