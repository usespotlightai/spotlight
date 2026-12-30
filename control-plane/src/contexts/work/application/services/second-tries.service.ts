import type { RunFactsPort } from '@runs/application/ports/run-facts.port';
import { firstOf } from '@shared-kernel/domain/item-at';
import type { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import type { RunTraces } from '@work/application/services/run-traces.service';
import { canPass } from '@work/domain/services/passing-failures';

/** Whether an agent may try a question of a task again after its run. In doubt it may not. */
export class SecondTries {
  constructor(
    private readonly runs: RunFactsPort,
    private readonly traces: Pick<RunTraces, 'leftAnything'>,
  ) {}

  /** Whether the run failed, and another one may follow. */
  async mayFollow(runId: RunId): Promise<boolean> {
    const run = firstOf(await this.runs.of([runId]));

    return (
      run?.state === 'failed' &&
      !run.stopRequested &&
      canPass(run.failure) &&
      !(await this.traces.leftAnything(runId))
    );
  }
}
