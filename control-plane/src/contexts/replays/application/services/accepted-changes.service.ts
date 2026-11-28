import type { InsightsPort } from '@replays/application/ports/insights.port';
import type { JudgedRunsPort } from '@replays/application/ports/judged-runs.port';
import type { PulledChangesPort } from '@replays/application/ports/pulled-changes.port';
import type { AcceptedChange } from '@replays/domain/services/judge-evidence';
import { AcceptedReference } from '@replays/domain/value-objects/accepted-reference.vo';
import type { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';

export class AcceptedChanges {
  constructor(
    private readonly runs: JudgedRunsPort,
    private readonly pulled: PulledChangesPort,
    private readonly insights: InsightsPort,
  ) {}

  async referencesOf(
    runs: readonly RunId[],
  ): Promise<ReadonlyMap<string, AcceptedReference>> {
    const accepted = await this.insights.acceptedChangesOf(runs);
    const references = new Map<string, AcceptedReference>();

    for (const [run, acceptedRun] of accepted) {
      references.set(
        run,
        AcceptedReference.of({
          run: acceptedRun,
          stacks: await this.pulled.referenceStacks(acceptedRun),
        }),
      );
    }

    return references;
  }

  async of(reference: AcceptedReference): Promise<AcceptedChange | null> {
    const pushed =
      reference.stacks.length > 0
        ? await this.pulled.hunksOf(reference.stacks)
        : [];

    if (pushed === null) {
      return null;
    }
    if (pushed.length > 0) {
      return { source: 'pull-request', hunks: pushed };
    }

    const run = await this.runs.of(reference.run);

    return run && run.hunks.length > 0
      ? { source: 'accepted-run', hunks: run.hunks }
      : null;
  }
}
