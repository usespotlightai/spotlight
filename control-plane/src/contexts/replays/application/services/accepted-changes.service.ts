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
      const reference = AcceptedReference.of({
        run: acceptedRun,
        stacks: await this.pulled.referenceStacks(acceptedRun),
      });

      if (await this.of(reference)) {
        references.set(run, reference);
      }
    }

    return references;
  }

  /**
   * Whether a pinned reference still gives the judge something to compare
   * with: a change, or, where the accepted run changed no file and pushed
   * nothing, the note it handed the task over with. One that gives neither
   * (its stacks are gone, or the run left no hunks and no handover) would
   * judge every replay of its entry `no-reference`.
   */
  async resolves(reference: AcceptedReference): Promise<boolean> {
    return (await this.of(reference)) !== null;
  }

  async of(reference: AcceptedReference): Promise<AcceptedChange | null> {
    const pulled =
      reference.stacks.length > 0
        ? await this.pulled.changeOf(reference.stacks)
        : { hunks: [], pushed: false };

    if (pulled === null) {
      return null;
    }
    if (pulled.hunks.length > 0) {
      return {
        source: pulled.pushed ? 'pull-request' : 'accepted-run',
        hunks: pulled.hunks,
      };
    }

    const run = await this.runs.of(reference.run);

    if (run && run.hunks.length > 0) {
      return { source: 'accepted-run', hunks: run.hunks };
    }

    return reference.stacks.length === 0 && run?.handover
      ? { source: 'accepted-handover', handover: run.handover }
      : null;
  }
}
