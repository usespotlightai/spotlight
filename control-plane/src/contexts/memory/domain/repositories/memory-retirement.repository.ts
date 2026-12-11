import type { MemoryRetirement } from '@memory/domain/aggregates/memory-retirement.aggregate';
import type { MemoryRetirementId } from '@memory/domain/value-objects/memory-retirement-id.vo';
import type { MemoryRevisionId } from '@memory/domain/value-objects/memory-revision-id.vo';
import type { MemorySetId } from '@memory/domain/value-objects/memory-set-id.vo';
import type { PullRequestUrl } from '@shared-kernel/domain/value-objects/pull-request-url.vo';
import type { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';

export const MEMORY_RETIREMENTS = Symbol('MEMORY_RETIREMENTS');

export interface MemoryRetirementRepository {
  withId(id: MemoryRetirementId): Promise<MemoryRetirement | null>;

  /** Reads it for update, inside the caller's transaction. */
  withIdLocked(id: MemoryRetirementId): Promise<MemoryRetirement | null>;

  latestOf(
    teamId: TeamId,
    revisions: readonly MemoryRevisionId[],
  ): Promise<readonly MemoryRetirement[]>;

  openedIn(url: PullRequestUrl): Promise<readonly MemoryRetirement[]>;

  openedFor(setId: MemorySetId): Promise<readonly MemoryRetirement[]>;

  /** Every retirement whose pull request Spotlight still knows as open. */
  opened(): Promise<readonly MemoryRetirement[]>;

  nextDueJob(now: Date): Promise<MemoryRetirement | null>;

  save(retirement: MemoryRetirement): Promise<void>;
}
