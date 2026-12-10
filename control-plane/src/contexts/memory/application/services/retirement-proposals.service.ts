import type {
  OwnedMemory,
  ProposedRetirement,
  RetirementProposalOutcome,
  RetirementProposalsPort,
  RetirementReview,
} from '@memory/application/ports/retirement-proposals.port';
import type { StandingMemoriesPort } from '@memory/application/ports/standing-memories.port';
import { MemoryRetirement } from '@memory/domain/aggregates/memory-retirement.aggregate';
import { MemoryRetirementAlreadyWaitingError } from '@memory/domain/exceptions/memory-retirement-already-waiting.error';
import type { MemoryRetirementRepository } from '@memory/domain/repositories/memory-retirement.repository';
import type { MemorySetRepository } from '@memory/domain/repositories/memory-set.repository';
import { MemoryRetirementId } from '@memory/domain/value-objects/memory-retirement-id.vo';
import { MemoryRevisionId } from '@memory/domain/value-objects/memory-revision-id.vo';
import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import type { IdGeneratorPort } from '@shared-kernel/application/ports/id-generator.port';
import type { TransactionPort } from '@shared-kernel/application/ports/transaction.port';
import { firstOf } from '@shared-kernel/domain/item-at';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';

const HELD_FOR_DAYS = 90;

const WAITING =
  'a pull request that deletes this memory already waits for the team';

const heldUntil = (at: Date): Date =>
  new Date(at.getTime() + HELD_FOR_DAYS * 24 * 60 * 60 * 1000);

const reviewOf = (retirement: MemoryRetirement): RetirementReview => {
  const { stage } = retirement;

  switch (stage.kind) {
    case 'proposed':
      return { state: 'pending', pullRequest: null };
    case 'opened':
      return { state: 'pending', pullRequest: stage.pullRequest.url.value };
    case 'merged':
      return { state: 'applied', pullRequest: stage.pullRequest.url.value };
    case 'closed':
      return {
        state: 'rejected',
        pullRequest: stage.pullRequest?.url.value ?? null,
        decidedAt: stage.at,
        heldUntil: stage.pullRequest === null ? stage.at : heldUntil(stage.at),
      };
  }
};

const refusalOf = (
  latest: MemoryRetirement | undefined,
  now: Date,
): string | null => {
  if (!latest) {
    return null;
  }

  const review = reviewOf(latest);

  if (review.state === 'pending') {
    return WAITING;
  }

  if (review.state === 'applied') {
    return 'the memory is already forgotten';
  }

  return review.heldUntil > now
    ? `the team kept this memory against the same finding in the last ${HELD_FOR_DAYS} days`
    : null;
};

export class RetirementProposals implements RetirementProposalsPort {
  constructor(
    private readonly standing: StandingMemoriesPort,
    private readonly sets: MemorySetRepository,
    private readonly retirements: MemoryRetirementRepository,
    private readonly transaction: TransactionPort,
    private readonly ids: IdGeneratorPort,
    private readonly clock: ClockPort,
  ) {}

  async propose(
    retirement: ProposedRetirement,
  ): Promise<RetirementProposalOutcome> {
    try {
      return await this.proposed(retirement);
    } catch (error) {
      if (error instanceof MemoryRetirementAlreadyWaitingError) {
        return { outcome: 'refused', reason: WAITING };
      }
      throw error;
    }
  }

  private proposed(
    retirement: ProposedRetirement,
  ): Promise<RetirementProposalOutcome> {
    const teamId = TeamId.of(retirement.teamId);
    const revisionId = MemoryRevisionId.of(retirement.revisionId);

    return this.transaction.inTransaction(async () => {
      const now = this.clock.now();
      const memory = firstOf(await this.standing.withRevisions([revisionId]));

      if (!memory || !memory.isTeams(teamId) || !memory.standsNow) {
        return {
          outcome: 'refused',
          reason: 'the memory no longer stands in its memory set',
        };
      }

      const refusal = refusalOf(
        firstOf(await this.retirements.latestOf(teamId, [revisionId])),
        now,
      );

      if (refusal !== null) {
        return { outcome: 'refused', reason: refusal };
      }

      const set = await this.sets.withId(memory.setId);

      if (!set?.writable || !set.source) {
        return {
          outcome: 'refused',
          reason:
            'Spotlight cannot write to the folder the memory set sends, so it cannot open a pull request that deletes it',
        };
      }

      const proposed = MemoryRetirement.propose({
        id: MemoryRetirementId.of(this.ids.generate()),
        set,
        revisionId,
        reason: retirement.reason,
        at: now,
      });

      await this.retirements.save(proposed);

      return { outcome: 'proposed', retirementId: proposed.id.value };
    });
  }

  async latestReviewsOf(
    teamId: string,
    revisions: readonly string[],
  ): Promise<ReadonlyMap<string, RetirementReview>> {
    const latest = await this.retirements.latestOf(
      TeamId.of(teamId),
      revisions.map((each) => MemoryRevisionId.of(each)),
    );

    return new Map(
      latest.map((each) => [each.revisionId.value, reviewOf(each)]),
    );
  }

  async reviewIn(
    memory: OwnedMemory,
    retirementId: string,
  ): Promise<RetirementReview | null> {
    const retirement = await this.retirements.withId(
      MemoryRetirementId.of(retirementId),
    );

    return retirement &&
      retirement.teamId.value === memory.teamId &&
      retirement.revisionId.value === memory.revisionId
      ? reviewOf(retirement)
      : null;
  }
}
