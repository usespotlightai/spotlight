import type { MemoryRelevancePort } from '@memory/application/ports/memory-relevance.port';
import type { StandingMemoriesPort } from '@memory/application/ports/standing-memories.port';
import type { MemoryKey } from '@memory/domain/value-objects/memory-key.vo';
import { PlannedMemories } from '@memory/domain/value-objects/planned-memories.vo';
import type { RecallWords } from '@memory/domain/value-objects/recall-words.vo';
import type { RunContext } from '@memory/domain/value-objects/run-context';
import type { StandingMemory } from '@memory/domain/value-objects/standing-memory.vo';
import type { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';

export class ApplicableMemories {
  constructor(
    private readonly standing: StandingMemoriesPort,
    private readonly relevance: MemoryRelevancePort,
  ) {}

  async at(
    runContext: RunContext,
    asOf: Date | null = null,
    planned: PlannedMemories = PlannedMemories.none(),
  ): Promise<StandingMemory[]> {
    return (await this.ofTeam(runContext.teamId, asOf, planned)).filter(
      (each) => each.scope.appliesAt(runContext),
    );
  }

  /** What is laid out in a run's memory folder: what applies there, and what is about a repository it checked out. */
  async laidOut(
    runContext: RunContext,
    asOf: Date | null = null,
    planned: PlannedMemories = PlannedMemories.none(),
  ): Promise<StandingMemory[]> {
    return (await this.ofTeam(runContext.teamId, asOf, planned)).filter(
      (each) => each.laidOutFor(runContext, asOf),
    );
  }

  async withKeys(
    teamId: TeamId,
    keys: readonly MemoryKey[],
    asOf: Date | null,
    planned: PlannedMemories = PlannedMemories.none(),
  ): Promise<StandingMemory[]> {
    return [
      ...(await this.standing.withKeys(teamId, keys, asOf)).filter(
        (each) => !planned.replaces(each.key),
      ),
      ...planned.withKeys(keys),
    ];
  }

  async recalled(
    teamId: TeamId,
    words: RecallWords,
    max: number,
    asOf: Date | null,
    planned: PlannedMemories = PlannedMemories.none(),
  ): Promise<StandingMemory[]> {
    if (!planned.isEmpty) {
      return this.recalledAmong(
        await this.ofTeam(teamId, asOf, planned),
        words,
        max,
      );
    }

    const ids = await this.relevance.recall(teamId, words, max, asOf);
    const found = await this.standing.withRevisions(ids);

    return ids.flatMap((id) => {
      const memory = found.find((each) => each.revisionId.equals(id));

      return memory && memory.isTeams(teamId) && memory.standsAt(asOf)
        ? [memory]
        : [];
    });
  }

  private async ofTeam(
    teamId: TeamId,
    asOf: Date | null,
    planned: PlannedMemories,
  ): Promise<StandingMemory[]> {
    return planned.over(await this.standing.ofTeam(teamId, asOf));
  }

  private async recalledAmong(
    memories: readonly StandingMemory[],
    words: RecallWords,
    max: number,
  ): Promise<StandingMemory[]> {
    const ranks = await this.relevance.recallTexts(
      memories.map((each) => each.body.value),
      words,
    );

    return memories
      .map((memory, index) => ({ memory, rank: ranks[index] ?? 0 }))
      .filter((each) => each.rank > 0)
      .sort(
        (one, other) =>
          other.rank - one.rank ||
          other.memory.stoodFrom.getTime() - one.memory.stoodFrom.getTime() ||
          one.memory.revisionId.value.localeCompare(
            other.memory.revisionId.value,
          ),
      )
      .slice(0, max)
      .map((each) => each.memory);
  }
}
