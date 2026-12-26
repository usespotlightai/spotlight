import type { MemorySet } from '@memory/domain/aggregates/memory-set.aggregate';
import { forgetReasonOf } from '@memory/domain/entities/memory-proposal.entity';
import type { Memory } from '@memory/domain/entities/memory.entity';
import { InvalidMemoryError } from '@memory/domain/exceptions/invalid-memory.error';
import { MemoryAlreadyForgottenError } from '@memory/domain/exceptions/memory-already-forgotten.error';
import { MemoryFolderNotWritableError } from '@memory/domain/exceptions/memory-folder-not-writable.error';
import { MemoryKeptByTeamError } from '@memory/domain/exceptions/memory-kept-by-team.error';
import { MemoryRetirementAlreadyWaitingError } from '@memory/domain/exceptions/memory-retirement-already-waiting.error';
import {
  MEMORY_RETIREMENT_LIFECYCLE,
  type MemoryRetirementState,
} from '@memory/domain/lifecycles/memory-retirement.lifecycle';
import type { MemoryKey } from '@memory/domain/value-objects/memory-key.vo';
import type { MemoryName } from '@memory/domain/value-objects/memory-name.vo';
import type { MemoryRetirementId } from '@memory/domain/value-objects/memory-retirement-id.vo';
import type { MemoryRevisionId } from '@memory/domain/value-objects/memory-revision-id.vo';
import type { MemorySetId } from '@memory/domain/value-objects/memory-set-id.vo';
import { InconsistentStateError } from '@shared-kernel/domain/exceptions/inconsistent-state.error';
import type { HasPendingJob } from '@shared-kernel/domain/has-pending-job';
import type { StateOf } from '@shared-kernel/domain/lifecycle';
import { PendingJob } from '@shared-kernel/domain/value-objects/pending-job.vo';
import type { PullRequestUrl } from '@shared-kernel/domain/value-objects/pull-request-url.vo';
import type { Repository } from '@shared-kernel/domain/value-objects/repository.vo';
import type { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

/** How long a memory the team kept, by closing the pull request that deleted it, is held from another retirement. */
const RETIREMENT_HELD_FOR_DAYS = 90;

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Where a retirement leaves its memory: waiting for its pull request, forgotten once it merged, or kept once it
 * closed. A kept memory is held from another retirement until `heldUntil`.
 */
export type RetirementStanding =
  | { readonly kind: 'waiting'; readonly pullRequest: PullRequestUrl | null }
  | { readonly kind: 'forgotten'; readonly pullRequest: PullRequestUrl }
  | {
      readonly kind: 'kept';
      readonly pullRequest: PullRequestUrl | null;
      readonly at: Date;
      readonly heldUntil: Date;
    };

export interface RetirementPullRequest {
  readonly number: number;
  readonly url: PullRequestUrl;
}

export type MemoryRetirementStage = StateOf<
  MemoryRetirementState,
  {
    proposed: { job: PendingJob | null };
    opened: { pullRequest: RetirementPullRequest };
    merged: { pullRequest: RetirementPullRequest; at: Date };
    closed: { pullRequest: RetirementPullRequest | null; at: Date };
  }
>;

interface State {
  readonly id: MemoryRetirementId;
  readonly workspaceId: WorkspaceId;
  readonly teamId: TeamId;
  readonly setId: MemorySetId;
  readonly name: MemoryName;
  readonly key: MemoryKey;
  readonly revisionId: MemoryRevisionId;
  readonly reason: string;
  readonly repository: Repository;
  readonly path: string;
  readonly proposedAt: Date;
  readonly stage: MemoryRetirementStage;
  readonly version: number;
}

/**
 * A proposal to retire a memory that kept not helping: a pull request that deletes its file from the folder its
 * memory set sends. It settles when the pull request merges or closes, or when an apply removes the file.
 */
export class MemoryRetirement implements HasPendingJob<MemoryRetirement> {
  private constructor(private readonly state: State) {}

  /**
   * Proposes retiring a memory, given the latest retirement of the same revision: refused while one waits, once one
   * forgot it, and while the team's keeping of it still holds.
   */
  static propose(input: {
    id: MemoryRetirementId;
    set: MemorySet;
    revisionId: MemoryRevisionId;
    reason: string;
    at: Date;
    latest: MemoryRetirement | null;
  }): MemoryRetirement {
    const { set, latest } = input;
    const standing = latest?.standing;

    if (standing?.kind === 'waiting') {
      throw new MemoryRetirementAlreadyWaitingError(input.revisionId.value);
    }

    if (standing?.kind === 'forgotten') {
      throw new MemoryAlreadyForgottenError(input.revisionId.value);
    }

    if (standing?.kind === 'kept' && standing.heldUntil > input.at) {
      throw new MemoryKeptByTeamError(
        input.revisionId.value,
        RETIREMENT_HELD_FOR_DAYS,
      );
    }

    const memory = set.memories.find((each) =>
      each.revisionId.equals(input.revisionId),
    );

    if (!memory) {
      throw new InvalidMemoryError(
        'is retired only while its file stands in its memory set',
      );
    }

    if (!set.writable || !set.source) {
      throw new MemoryFolderNotWritableError(set.id.value);
    }

    return new MemoryRetirement({
      id: input.id,
      workspaceId: set.workspaceId,
      teamId: set.teamId,
      setId: set.id,
      name: memory.name,
      key: set.keyOf(memory.name),
      revisionId: input.revisionId,
      reason: forgetReasonOf(input.reason),
      repository: set.source.repository,
      path: set.source.fileOf(memory.name.value),
      proposedAt: input.at,
      stage: { kind: 'proposed', job: PendingJob.fresh() },
      version: 0,
    });
  }

  static rehydrate(input: Omit<State, never>): MemoryRetirement {
    if (input.version < 1) {
      throw new InconsistentStateError(
        'memory retirement',
        'was stored without a version',
      );
    }

    return new MemoryRetirement({
      ...input,
      reason: forgetReasonOf(input.reason),
    });
  }

  get id(): MemoryRetirementId {
    return this.state.id;
  }

  get workspaceId(): WorkspaceId {
    return this.state.workspaceId;
  }

  get teamId(): TeamId {
    return this.state.teamId;
  }

  get setId(): MemorySetId {
    return this.state.setId;
  }

  get name(): MemoryName {
    return this.state.name;
  }

  get key(): MemoryKey {
    return this.state.key;
  }

  get revisionId(): MemoryRevisionId {
    return this.state.revisionId;
  }

  get reason(): string {
    return this.state.reason;
  }

  get repository(): Repository {
    return this.state.repository;
  }

  get path(): string {
    return this.state.path;
  }

  get proposedAt(): Date {
    return this.state.proposedAt;
  }

  get stage(): MemoryRetirementStage {
    return this.state.stage;
  }

  get version(): number {
    return this.state.version;
  }

  get isNew(): boolean {
    return this.state.version === 0;
  }

  get standing(): RetirementStanding {
    const { stage } = this.state;

    switch (stage.kind) {
      case 'proposed':
        return { kind: 'waiting', pullRequest: null };
      case 'opened':
        return { kind: 'waiting', pullRequest: stage.pullRequest.url };
      case 'merged':
        return { kind: 'forgotten', pullRequest: stage.pullRequest.url };
      case 'closed':
        return {
          kind: 'kept',
          pullRequest: stage.pullRequest?.url ?? null,
          at: stage.at,
          heldUntil:
            stage.pullRequest === null
              ? stage.at
              : new Date(
                  stage.at.getTime() + RETIREMENT_HELD_FOR_DAYS * DAY_MS,
                ),
        };
    }
  }

  get pullRequest(): RetirementPullRequest | null {
    const { stage } = this.state;

    return stage.kind === 'proposed' ? null : stage.pullRequest;
  }

  /**
   * Its memory, while it still stands as it was found, in the same file of a folder Spotlight may write to. One the
   * team changed since has a new revision, which nothing was found about.
   */
  foundIn(set: MemorySet | null): Memory | null {
    const { source, writable } = set ?? { source: null, writable: false };
    const memory = set?.standing(this.name) ?? null;

    return writable &&
      source !== null &&
      source.repository.equals(this.repository) &&
      source.fileOf(this.name.value) === this.path &&
      memory?.revisionId.equals(this.revisionId) === true
      ? memory
      : null;
  }

  opened(pullRequest: RetirementPullRequest): MemoryRetirement {
    return this.with({
      kind: MEMORY_RETIREMENT_LIFECYCLE.next('open', this.state.stage.kind),
      pullRequest,
    });
  }

  pullRequestSettled(input: {
    url: PullRequestUrl;
    merged: boolean;
    at: Date;
  }): MemoryRetirement {
    const { stage } = this.state;

    if (stage.kind !== 'opened' || !stage.pullRequest.url.equals(input.url)) {
      return this;
    }

    return input.merged
      ? this.with({
          kind: MEMORY_RETIREMENT_LIFECYCLE.next('merge', stage.kind),
          pullRequest: stage.pullRequest,
          at: input.at,
        })
      : this.closed(input.at);
  }

  /**
   * Settles once its memory set, null when it was deleted, no longer has a file of the name it deletes. One an earlier
   * apply removed and a later one brought back stands, so it goes by the set as it is now.
   */
  gone(set: MemorySet | null, at: Date): MemoryRetirement {
    const { stage } = this.state;

    if (stage.kind !== 'opened' || set?.standing(this.name)) {
      return this;
    }

    return this.with({
      kind: MEMORY_RETIREMENT_LIFECYCLE.next('merge', stage.kind),
      pullRequest: stage.pullRequest,
      at,
    });
  }

  /** Closes: the team closed its pull request, or Spotlight opens none. */
  closed(at: Date): MemoryRetirement {
    return this.with({
      kind: MEMORY_RETIREMENT_LIFECYCLE.next('close', this.state.stage.kind),
      pullRequest: this.pullRequest,
      at,
    });
  }

  get hasPendingJob(): boolean {
    return this.job !== null;
  }

  get jobExhausted(): boolean {
    return this.job?.exhausted ?? false;
  }

  leaseJob(now: Date): MemoryRetirement {
    const { job } = this;

    if (!job?.isDue(now) || job.exhausted) {
      throw new InconsistentStateError(
        'memory retirement',
        'leased a pull request that was not due',
      );
    }

    return this.withJob(job.lease(now));
  }

  scheduleRetry(now: Date): MemoryRetirement {
    return this.job ? this.withJob(this.job.scheduleRetry(now)) : this;
  }

  waitJob(now: Date): MemoryRetirement {
    return this.job ? this.withJob(this.job.wait(now)) : this;
  }

  deadLetter(now: Date): MemoryRetirement {
    return this.closed(now);
  }

  get job(): PendingJob | null {
    const { stage } = this.state;

    return stage.kind === 'proposed' ? stage.job : null;
  }

  private withJob(job: PendingJob): MemoryRetirement {
    const { stage } = this.state;

    return stage.kind === 'proposed' ? this.with({ ...stage, job }) : this;
  }

  private with(stage: MemoryRetirementStage): MemoryRetirement {
    return new MemoryRetirement({ ...this.state, stage });
  }
}
