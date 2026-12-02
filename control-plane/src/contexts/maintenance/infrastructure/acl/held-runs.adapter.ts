import type {
  HeldRun,
  HeldRunsPort,
} from '@maintenance/application/ports/held-runs.port';
import type { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import type { RunnerId } from '@shared-kernel/domain/value-objects/runner-id.vo';
import type { WorkRunLookupPort } from '@work/application/ports/work-run-lookup.port';

export class HeldRuns implements HeldRunsPort {
  constructor(private readonly runs: WorkRunLookupPort) {}

  async heldBy(runId: RunId, runner: RunnerId): Promise<HeldRun | null> {
    const leased = await this.runs.leasedBy(runId, runner);
    const run = leased && (await this.runs.run(runId));

    return leased && run
      ? {
          runId: leased.id,
          teamId: leased.teamId,
          taskId: leased.taskId ?? leased.replayedTaskId,
          replayedAsOf: leased.trial ? leased.asOf : null,
          setups: run.setups,
        }
      : null;
  }
}
