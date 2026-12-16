import type { RunJournalPort } from '@runs/application/ports/run-journal.port';
import type { Run } from '@runs/domain/aggregates/run.aggregate';
import { RUNNER_UPDATED } from '@runs/domain/value-objects/journal-entry-type';

// Notes, in the next attempt of each run that waits for a sandbox, that the attempt moves to the host's updated runner.
export class RunnerUpdateMarks {
  constructor(private readonly journal: RunJournalPort) {}

  async moved(
    runs: readonly Run[],
    sandboxId: string,
    at: Date,
  ): Promise<void> {
    for (const run of runs) {
      await this.journal.appendControlPlaneEntry(
        run.attempt,
        { type: RUNNER_UPDATED, at },
        `${RUNNER_UPDATED}:${sandboxId}`,
      );
    }
  }
}
