import type { MemoryRelevancePort } from '@memory/application/ports/memory-relevance.port';
import type { StandingMemoriesPort } from '@memory/application/ports/standing-memories.port';
import type { MemoryProposal } from '@memory/domain/entities/memory-proposal.entity';
import type { MemoryProposalSetRepository } from '@memory/domain/repositories/memory-proposal-set.repository';
import {
  type MeaningfulWords,
  Resemblance,
} from '@memory/domain/services/resemblance';
import type { MemoryBody } from '@memory/domain/value-objects/memory-body';
import type { StandingMemory } from '@memory/domain/value-objects/standing-memory.vo';

import { firstOf, itemAt } from '@shared-kernel/domain/item-at';

type Said = Pick<MemoryProposal, 'body' | 'scope'>;

/** What the team remembers, or still has to decide on, that is about the same as a proposal. */
export class AlikeMemories {
  constructor(
    private readonly standing: StandingMemoriesPort,
    private readonly proposals: MemoryProposalSetRepository,
    private readonly relevance: MemoryRelevancePort,
  ) {}

  async standingLike(proposal: Said): Promise<readonly StandingMemory[]> {
    return this.like(
      proposal,
      await this.standing.ofTeam(proposal.scope.teamId, null),
      Resemblance.alike,
    );
  }

  async pendingInTheWordsOf(
    proposal: Said,
  ): Promise<readonly MemoryProposal[]> {
    const { teamId } = proposal.scope;
    const pending = (await this.proposals.pendingIn(teamId))
      .flatMap((set) => set.proposals)
      .filter(
        (each) =>
          each.pending && !each.forgets && each.scope.teamId.equals(teamId),
      );

    return this.like(proposal, pending, Resemblance.inTheSameWords);
  }

  private async like<
    T extends { readonly body: MemoryBody; readonly scope: Said['scope'] },
  >(
    proposal: Said,
    others: readonly T[],
    holds: (one: MeaningfulWords, other: MeaningfulWords) => boolean,
  ): Promise<readonly T[]> {
    const near = others.filter((each) => each.scope.overlaps(proposal.scope));

    if (near.length === 0) {
      return [];
    }

    const [mine, theirs] = await Promise.all([
      this.relevance.wordsOf([proposal.body.value]),
      this.relevance.wordsOf(near.map((each) => each.body.value)),
    ]);
    const words = firstOf(mine);

    return near.filter((_, at) => {
      const other = itemAt(theirs, at);

      return words !== undefined && other !== undefined && holds(words, other);
    });
  }
}
