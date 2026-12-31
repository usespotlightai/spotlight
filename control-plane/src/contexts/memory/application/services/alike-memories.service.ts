import type { MemoryRelevancePort } from '@memory/application/ports/memory-relevance.port';
import type { StandingMemoriesPort } from '@memory/application/ports/standing-memories.port';
import type { MemoryProposal } from '@memory/domain/entities/memory-proposal.entity';
import type { MemoryProposalSetRepository } from '@memory/domain/repositories/memory-proposal-set.repository';
import {
  LessonNovelty,
  type Worded,
} from '@memory/domain/services/lesson-novelty';
import type { MemoryBody } from '@memory/domain/value-objects/memory-body';
import type { MemoryKey } from '@memory/domain/value-objects/memory-key.vo';
import type { StandingMemory } from '@memory/domain/value-objects/standing-memory.vo';
import { itemAt } from '@shared-kernel/domain/item-at';
import type { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';

/** Finds what the team remembers, or still has to decide on, and compares it with a proposal. */
export class AlikeMemories {
  constructor(
    private readonly standing: StandingMemoriesPort,
    private readonly proposals: MemoryProposalSetRepository,
    private readonly relevance: MemoryRelevancePort,
  ) {}

  async standingLike(
    proposal: MemoryProposal,
  ): Promise<readonly StandingMemory[]> {
    const standing = await this.standingNear(proposal);

    return LessonNovelty.alike(await this.wordedOne(proposal), standing);
  }

  async assertNamesAlike(
    proposal: MemoryProposal,
    named: readonly MemoryKey[],
  ): Promise<void> {
    const standing = await this.standingNear(proposal);

    LessonNovelty.assertNamesAlike(
      await this.wordedOne(proposal),
      standing,
      named,
    );
  }

  async assertNotProposed(
    teamId: TeamId,
    lesson: readonly MemoryProposal[],
  ): Promise<void> {
    const pending = (await this.proposals.pendingIn(teamId))
      .flatMap((set) => set.proposals)
      .filter((each) => each.pending && each.scope.teamId.equals(teamId));

    LessonNovelty.assertNotProposed(
      await this.worded(lesson),
      await this.worded(pending),
    );
  }

  private async standingNear({
    scope,
  }: MemoryProposal): Promise<readonly Worded<StandingMemory>[]> {
    const standing = await this.standing.ofTeam(scope.teamId, null);

    return this.worded(standing.filter((each) => each.scope.overlaps(scope)));
  }

  private async wordedOne(
    proposal: MemoryProposal,
  ): Promise<Worded<MemoryProposal>> {
    const [words = new Set<string>()] = await this.relevance.wordsOf([
      proposal.body.value,
    ]);

    return { said: proposal, words };
  }

  private async worded<T extends { readonly body: MemoryBody }>(
    memories: readonly T[],
  ): Promise<readonly Worded<T>[]> {
    const words = await this.relevance.wordsOf(
      memories.map(({ body }) => body.value),
    );

    return memories.map((said, at) => ({
      said,
      words: itemAt(words, at) ?? new Set<string>(),
    }));
  }
}
