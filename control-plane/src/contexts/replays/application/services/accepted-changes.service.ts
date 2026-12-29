import type { InsightsPort } from '@replays/application/ports/insights.port';
import type { JudgedRunsPort } from '@replays/application/ports/judged-runs.port';
import type { PulledChangesPort } from '@replays/application/ports/pulled-changes.port';
import { RecentQuestions } from '@replays/application/services/recent-questions';
import {
  type AcceptedChange,
  acceptedChangeOf,
  referenceQuestionOf,
} from '@replays/domain/services/judge-evidence';
import { AcceptedReference } from '@replays/domain/value-objects/accepted-reference.vo';
import type { ReferenceQuestion } from '@replays/domain/value-objects/reference-question';
import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import { sideBySide } from '@shared-kernel/application/services/side-by-side';
import { distinct } from '@shared-kernel/domain/distinct';
import type { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';

// Resolving one run takes several database connections at once, of the few that everything shares.
const RESOLVED_AT_ONCE = { inAll: 2, each: 2 };

/**
 * How fresh the answer for an accepted run must be: read `now`, read since a time, or a `recent` one of the last ten
 * minutes. A recent one may only refuse: it is never pinned in a stored set, as whatever starts a paid run goes by that.
 */
export type ReferenceFreshness = PinnedFreshness | 'recent';

export type PinnedFreshness = 'now' | { readonly since: Date };

export class AcceptedChanges {
  readonly #questions = new RecentQuestions();

  constructor(
    private readonly runs: JudgedRunsPort,
    private readonly pulled: PulledChangesPort,
    private readonly insights: InsightsPort,
    private readonly clock: ClockPort,
  ) {}

  // Runs sent back on one task share the run people accepted, and resolving it reads its whole journal: each accepted run is resolved once.
  async referencesOf(
    runs: readonly RunId[],
    freshness: ReferenceFreshness = 'now',
  ): Promise<ReadonlyMap<string, AcceptedReference>> {
    const accepted = await this.insights.acceptedChangesOf(runs);
    const resolved = new Map<string, AcceptedReference>();

    this.#questions.forgetOld(this.clock.now());
    await sideBySide(
      distinct([...accepted.values()]),
      () => 'accepted runs',
      RESOLVED_AT_ONCE,
      async (acceptedRun) => {
        const reference = await this.referenceTo(acceptedRun, freshness);

        if (reference) {
          resolved.set(acceptedRun.value, reference);
        }
      },
    );

    return new Map(
      [...accepted].flatMap(([run, acceptedRun]) => {
        const reference = resolved.get(acceptedRun.value);

        return reference ? [[run, reference] as const] : [];
      }),
    );
  }

  private async referenceTo(
    run: RunId,
    freshness: ReferenceFreshness,
  ): Promise<AcceptedReference | null> {
    const reference = AcceptedReference.of({
      run,
      stacks: await this.pulled.referenceStacks(run),
    });
    const question = this.remembered(reference, freshness);

    if (question) {
      return AcceptedReference.of({ run, stacks: reference.stacks, question });
    }

    const readAt = this.clock.now();
    const asked = await this.reasked(reference);

    this.#questions.note(reference, asked?.question ?? null, readAt);

    return asked;
  }

  private remembered(
    reference: AcceptedReference,
    freshness: ReferenceFreshness,
  ): ReferenceQuestion | null {
    switch (freshness) {
      case 'now':
        return null;
      case 'recent':
        return this.#questions.recent(reference, this.clock.now());
      default:
        return this.#questions.since(reference, freshness.since);
    }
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
