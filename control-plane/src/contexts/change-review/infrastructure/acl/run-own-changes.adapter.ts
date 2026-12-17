import type { RunOwnChangesPort } from '@change-review/application/ports/run-own-changes.port';
import type { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import type { RunEvidencePort } from '@work/application/ports/run-evidence.port';

export class RunOwnChanges implements RunOwnChangesPort {
  constructor(private readonly runs: RunEvidencePort) {}

  async changedAmong(runs: readonly RunId[]): Promise<ReadonlySet<string>> {
    const changed = new Set<string>();

    for (const run of runs) {
      if ((await this.runs.ownChangeOf(run.value)) === true) {
        changed.add(run.value);
      }
    }

    return changed;
  }
}
