import type { RunJournalPort } from '@runs/application/ports/run-journal.port';
import type { Run } from '@runs/domain/aggregates/run.aggregate';
import { RUNNER_UPDATED } from '@runs/domain/value-objects/journal-entry-type';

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
