import type {
  OwnedMemory,
  ProposedRetirement,
  RetirementProposalOutcome,
  RetirementProposalsPort,
  RetirementReview,
} from '@memory/application/ports/retirement-proposals.port';
import type { StandingMemoriesPort } from '@memory/application/ports/standing-memories.port';
import { MemoryRetirement } from '@memory/domain/aggregates/memory-retirement.aggregate';
import { MemoryAlreadyForgottenError } from '@memory/domain/exceptions/memory-already-forgotten.error';
import { MemoryFolderNotWritableError } from '@memory/domain/exceptions/memory-folder-not-writable.error';
import { MemoryKeptByTeamError } from '@memory/domain/exceptions/memory-kept-by-team.error';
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

const reviewOf = (retirement: MemoryRetirement): RetirementReview => {
  const { standing } = retirement;

  switch (standing.kind) {
    case 'waiting':
      return {
        state: 'pending',
        pullRequest: standing.pullRequest?.value ?? null,
      };
    case 'forgotten':
      return { state: 'applied', pullRequest: standing.pullRequest.value };
    case 'kept':
      return {
        state: 'rejected',
        pullRequest: standing.pullRequest?.value ?? null,
        decidedAt: standing.at,
        heldUntil: standing.heldUntil,
      };
  }
};

const refusalOf = (error: unknown): string | null => {
  if (error instanceof MemoryRetirementAlreadyWaitingError) {
    return 'a pull request that deletes this memory already waits for the team';
  }

  if (error instanceof MemoryAlreadyForgottenError) {
    return 'the memory is already forgotten';
  }

  if (error instanceof MemoryFolderNotWritableError) {
    return 'Spotlight cannot write to the folder the memory set sends, so it cannot open a pull request that deletes it';
  }

  if (error instanceof MemoryKeptByTeamError) {
    return `the team kept this memory against the same finding in the last ${error.heldForDays} days`;
  }

  return null;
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
      const reason = refusalOf(error);

      if (reason !== null) {
        return { outcome: 'refused', reason };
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

      const latest =
        firstOf(await this.retirements.latestOf(teamId, [revisionId])) ?? null;
      const set = await this.sets.withId(memory.setId);

      if (!set) {
        return {
          outcome: 'refused',
          reason: 'the memory no longer stands in its memory set',
        };
      }

      const proposed = MemoryRetirement.propose({
        id: MemoryRetirementId.of(this.ids.generate()),
        set,
        revisionId,
        reason: retirement.reason,
        at: now,
        latest,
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
