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
   * Whether a pinned reference still gives the judge a change to compare
   * with. One that does not (its stacks are gone, or it has no stacks and the
   * run left no Edit or Write hunks, as when an agent edits through Bash)
   * would judge every replay of its entry `no-reference`.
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

    return run && run.hunks.length > 0
      ? { source: 'accepted-run', hunks: run.hunks }
      : null;
  }
}
