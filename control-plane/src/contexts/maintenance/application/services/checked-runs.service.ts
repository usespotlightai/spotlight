import type { HeldRunsPort } from '@maintenance/application/ports/held-runs.port';
import type { Pattern } from '@maintenance/domain/aggregates/pattern.aggregate';
import { UnknownRunError } from '@maintenance/domain/exceptions/unknown-run.error';
import type { PatternRepository } from '@maintenance/domain/repositories/pattern.repository';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { RunnerId } from '@shared-kernel/domain/value-objects/runner-id.vo';

export interface CheckedRun {
  readonly pattern: Pattern;
  readonly setups: ReadonlyMap<string, string>;
  readonly replayedAsOf: Date | null;
}

export class CheckedRuns {
  constructor(
    private readonly runs: HeldRunsPort,
    private readonly patterns: PatternRepository,
  ) {}

  async held(runId: string, runnerId: string): Promise<CheckedRun> {
    const run = await this.runs.heldBy(RunId.of(runId), RunnerId.of(runnerId));
    const pattern = run?.taskId
      ? await this.patterns.fixedIn(run.taskId)
      : null;

    if (!run || !pattern?.teamId.equals(run.teamId)) {
      throw new UnknownRunError(runId);
    }

    return { pattern, setups: run.setups, replayedAsOf: run.replayedAsOf };
  }
}
