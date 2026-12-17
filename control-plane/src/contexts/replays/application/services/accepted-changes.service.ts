import type { InsightsPort } from '@replays/application/ports/insights.port';
import type { JudgedRunsPort } from '@replays/application/ports/judged-runs.port';
import type { PulledChangesPort } from '@replays/application/ports/pulled-changes.port';
import {
  type AcceptedChange,
  acceptedChangeOf,
  referenceQuestionOf,
} from '@replays/domain/services/judge-evidence';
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
      const change = await this.of(reference);

      if (change) {
        references.set(
          run,
          AcceptedReference.of({
            run: reference.run,
            stacks: reference.stacks,
            question: referenceQuestionOf(change),
          }),
        );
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

  /**
   * The pinned reference with the question the judge asks of its replays now,
   * resolved from its own run and stacks; null where it no longer resolves.
   */
  async reasked(
    reference: AcceptedReference,
  ): Promise<AcceptedReference | null> {
    const change = await this.of(reference);

    return (
      change &&
      AcceptedReference.of({
        run: reference.run,
        stacks: reference.stacks,
        question: referenceQuestionOf(change),
      })
    );
  }

  async of(reference: AcceptedReference): Promise<AcceptedChange | null> {
    const stacks = reference.stacks.length > 0;
    const hunks = stacks ? await this.pulled.changeOf(reference.stacks) : [];

    return hunks === null
      ? null
      : acceptedChangeOf({ stacks, hunks }, await this.runs.of(reference.run));
  }
}
