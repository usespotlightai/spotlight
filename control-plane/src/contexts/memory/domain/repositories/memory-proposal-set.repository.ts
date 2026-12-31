import type { MemoryProposalSet } from '@memory/domain/aggregates/memory-proposal-set.aggregate';
import type { MemoryProposalId } from '@memory/domain/value-objects/memory-proposal-id.vo';
import type { MemoryProposalSetId } from '@memory/domain/value-objects/memory-proposal-set-id.vo';
import type { MemorySetId } from '@memory/domain/value-objects/memory-set-id.vo';
import type { SentFolder } from '@memory/domain/value-objects/memory-set-source.vo';
import type { PullRequestUrl } from '@shared-kernel/domain/value-objects/pull-request-url.vo';
import type { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import type { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';

export const MEMORY_PROPOSAL_SETS = Symbol('MEMORY_PROPOSAL_SETS');

export interface MemoryProposalSetRepository {
  add(set: MemoryProposalSet): Promise<void>;

  save(set: MemoryProposalSet): Promise<void>;

  withId(id: MemoryProposalSetId): Promise<MemoryProposalSet | null>;

  forTask(taskId: TaskId): Promise<MemoryProposalSet | null>;

  forTaskLocked(taskId: TaskId): Promise<MemoryProposalSet | null>;

  /** The proposal sets that hold any of these proposals. */
  holdingProposals(
    ids: readonly MemoryProposalId[],
  ): Promise<readonly MemoryProposalSet[]>;

  /** The proposal sets with a pull request at this address. */
  holding(url: PullRequestUrl): Promise<readonly MemoryProposalSet[]>;

  /** The proposal sets whose drafting gave up on some work: see `MemoryProposalSet.stalled`. */
  stalled(): Promise<readonly MemoryProposalSet[]>;

  /** The proposal sets with an accepted proposal of this team that waits for a writable folder, or a drafting in flight may place. */
  waitingForFolderIn(teamId: TeamId): Promise<readonly MemoryProposalSet[]>;

  /** The proposal sets with a proposal of this team that is not settled: see `MemoryProposal.pending`. */
  pendingIn(teamId: TeamId): Promise<readonly MemoryProposalSet[]>;

  /** The proposal sets with a pull request Spotlight still knows as open. */
  withOpenPullRequests(): Promise<readonly MemoryProposalSet[]>;

  /**
   * The proposal sets with a proposal written into this memory set, or by any set into the folder it sends, that no
   * apply has brought in yet: see `MemoryProposal.awaitsApply`.
   */
  writtenTo(
    setId: MemorySetId,
    folder: SentFolder | null,
  ): Promise<readonly MemoryProposalSet[]>;

  nextDueJob(now: Date): Promise<MemoryProposalSet | null>;
}
