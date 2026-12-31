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

  /** Whether the team already has the same proposal: to forget that memory, or to remember this in the same words. */
  async alreadyProposed(proposal: MemoryProposal): Promise<boolean> {
    const { teamId } = proposal.scope;
    const pending = (await this.proposals.pendingIn(teamId))
      .flatMap((set) => set.proposals)
      .filter((each) => each.pending && each.scope.teamId.equals(teamId));
    const forgotten = proposal.forgets?.key;

    if (forgotten) {
      return pending.some((each) => each.forgets?.key.equals(forgotten));
    }

    const said = await this.like(
      proposal,
      pending.filter((each) => !each.forgets),
      Resemblance.inTheSameWords,
    );

    return said.length > 0;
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

    const words = await this.relevance.wordsOf(
      [proposal, ...near].map((each) => each.body.value),
    );

    return near.filter((_, at) => {
      const mine = firstOf(words);
      const other = itemAt(words, at + 1);

      return mine !== undefined && other !== undefined && holds(mine, other);
    });
  }
}
