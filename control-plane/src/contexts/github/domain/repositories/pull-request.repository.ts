import type { PullRequest } from '@github/domain/aggregates/pull-request.aggregate';
import type { PullRequestUrl } from '@shared-kernel/domain/value-objects/pull-request-url.vo';
import type { Repository } from '@shared-kernel/domain/value-objects/repository.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

export interface PullRequestPlace {
  readonly workspaceId: WorkspaceId;
  readonly url: PullRequestUrl;
}

export interface PullRequestRepository {
  numbered(
    workspaceId: WorkspaceId,
    repository: Repository,
    number: number,
  ): Promise<PullRequest | null>;

  titled(
    workspaceId: WorkspaceId,
    repository: Repository,
    title: string,
  ): Promise<readonly PullRequest[]>;

  // The open pull requests that merge into the branch. One never read yet is taken to merge into the default branch.
  openInto(
    workspaceId: WorkspaceId,
    repository: Repository,
    branch: string,
    defaultBranch: string | null,
  ): Promise<readonly PullRequest[]>;

  lastUpdatedBefore(
    before: Date,
    after: PullRequest | null,
    max: number,
  ): Promise<readonly PullRequest[]>;

  withMergeabilityDueBy(
    now: Date,
    max: number,
  ): Promise<readonly PullRequest[]>;

  /** Where they are, not themselves, so that one that cannot be read holds up no other. */
  withInfrastructureRerunsDueBy(
    now: Date,
    max: number,
    except: readonly PullRequestPlace[],
  ): Promise<readonly PullRequestPlace[]>;

  ofWorkspace(
    workspaceId: WorkspaceId,
    after: PullRequestUrl | null,
    max: number,
  ): Promise<readonly PullRequest[]>;

  lockedAt(
    workspaceId: WorkspaceId,
    url: PullRequestUrl,
  ): Promise<PullRequest | null>;

  lockedUnlessBusy(
    workspaceId: WorkspaceId,
    url: PullRequestUrl,
  ): Promise<PullRequest | null>;

  add(pullRequest: PullRequest): Promise<void>;

  save(pullRequest: PullRequest): Promise<void>;

  remove(pullRequest: PullRequest): Promise<void>;
}
