// Pull requests kept in memory as the database keeps them, and the real sync over them. The pull request
// oracles share it.
import { PullRequestSync } from '@github/application/services/pull-request-sync.service';
import {
  PullRequest,
  type PullRequestSnapshot,
} from '@github/domain/aggregates/pull-request.aggregate';
import { PullRequestVersionConflictError } from '@github/domain/exceptions/pull-request-version-conflict.error';
import type { PullRequestRepository } from '@github/domain/repositories/pull-request.repository';
import { GitHubInstallation } from '@github/domain/value-objects/github-installation.vo';
import {
  headChecksOf,
  storedHeadChecksOf,
} from '@github/infrastructure/persistence/drizzle/mappers/head-checks.mapper';
import type { DomainEvent } from '@shared-kernel/domain/events/domain-event';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { PullRequestUrl } from '@shared-kernel/domain/value-objects/pull-request-url.vo';
import { Repository } from '@shared-kernel/domain/value-objects/repository.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

export type Constructed<T extends abstract new (...args: never) => unknown> =
  ConstructorParameters<T>;

export const WORKSPACE = WorkspaceId.of('ws_1');
export const REPOSITORY = Repository.of('acme/api');
export const FROM = {
  installation: GitHubInstallation.of('42'),
  workspaceId: WORKSPACE,
};

export const URL_7 = 'https://github.com/acme/api/pull/7';
export const OPENED_AT = new Date('2026-12-01T08:00:00Z');
export const NOW = new Date('2026-12-02T08:00:00Z');

export const snapshotOf = (
  over: Partial<PullRequestSnapshot> = {},
): PullRequestSnapshot => ({
  url: PullRequestUrl.of(
    `https://github.com/acme/api/pull/${over.number ?? 7}`,
  ),
  repository: REPOSITORY,
  number: 7,
  title: 'Retry uploads',
  body: null,
  author: 'ada',
  authorIsBot: false,
  base: 'main',
  branch: 'fix',
  size: { additions: 1, deletions: 1, changedFiles: 1 },
  openedAt: OPENED_AT,
  draft: false,
  markedReadyAt: null,
  markedDraftAt: null,
  state: 'open',
  closedAt: null,
  updatedAt: null,
  gitHubId: null,
  mergeCommit: null,
  ...over,
});

// The checks go through their stored form, as the database would keep them.
export const rehydratedAt = (
  saved: PullRequest,
  version: number,
): PullRequest =>
  PullRequest.rehydrate({
    workspaceId: saved.workspaceId,
    url: saved.url,
    repository: saved.repository,
    number: saved.number,
    title: saved.title,
    author: saved.author,
    authorIsBot: saved.authorIsBot,
    branch: saved.branch,
    size: saved.size,
    openedAt: saved.openedAt,
    draft: saved.draft,
    readyForReviewAt: saved.readyForReviewAt,
    draftPeriods: saved.draftPeriods,
    stage: saved.stage,
    updatedAt: saved.updatedAt,
    stateAt: saved.stateAt,
    reverts: saved.reverts,
    revertReason: saved.revertReason,
    reviews: saved.reviews,
    dismissedReviews: saved.dismissedReviews,
    comments: saved.comments,
    deletedComments: saved.deletedComments,
    botComments: saved.botComments,
    threads: saved.threads,
    revertedBy: saved.revertedBy,
    revertedBecause: saved.revertedBecause,
    mergeable: saved.mergeable,
    base: saved.base,
    mergeabilityDue: saved.mergeabilityDue,
    headChecks: headChecksOf(
      structuredClone(storedHeadChecksOf(saved.headChecks)),
    ),
    version,
  });

const savedAndRead = (saved: PullRequest): PullRequest =>
  rehydratedAt(saved, saved.version + 1);

export class PullRequestsInMemory implements PullRequestRepository {
  readonly events: DomainEvent[] = [];
  writes = 0;
  // How many of the next writes find that another one came first.
  conflicts = 0;
  // Those that cannot be removed, those that another transaction holds, and those that change while one waits for them.
  readonly stuck = new Set<string>();
  readonly busy = new Set<string>();
  readonly touched = new Map<string, PullRequest>();
  private readonly rows = new Map<string, PullRequest>();

  constructor(private readonly onEvent?: (event: DomainEvent) => void) {}

  get all(): readonly PullRequest[] {
    return [...this.rows.values()].sort((one, other) =>
      one.url.value < other.url.value ? -1 : 1,
    );
  }

  at(url: string): PullRequest | null {
    return this.rows.get(url) ?? null;
  }

  // As if stored earlier: it announces nothing.
  put(pullRequest: PullRequest): void {
    pullRequest.pullEvents();
    this.rows.set(pullRequest.url.value, savedAndRead(pullRequest));
  }

  numbered(
    _: WorkspaceId,
    __: Repository,
    number: number,
  ): Promise<PullRequest | null> {
    return Promise.resolve(
      this.all.find((each) => each.number === number) ?? null,
    );
  }

  titled(
    _: WorkspaceId,
    __: Repository,
    title: string,
  ): Promise<readonly PullRequest[]> {
    return Promise.resolve(this.all.filter((each) => each.title === title));
  }

  openInto(): Promise<readonly PullRequest[]> {
    return Promise.resolve(this.all.filter((each) => each.state === 'open'));
  }

  withMergeabilityDueBy(): Promise<readonly PullRequest[]> {
    return Promise.resolve([]);
  }

  withInfrastructureRerunsDueBy(): Promise<readonly PullRequest[]> {
    return Promise.resolve([]);
  }

  lastUpdatedBefore(
    before: Date,
    after: PullRequest | null,
    max: number,
  ): Promise<readonly PullRequest[]> {
    return Promise.resolve(
      this.all
        .filter((each) => (each.closedAt ?? each.updatedAt) < before)
        .filter((each) => !after || each.url.value > after.url.value)
        .slice(0, max),
    );
  }

  ofWorkspace(
    workspaceId: WorkspaceId,
    after: PullRequestUrl | null,
    max: number,
  ): Promise<readonly PullRequest[]> {
    return Promise.resolve(
      this.all
        .filter((each) => each.workspaceId.equals(workspaceId))
        .filter((each) => !after || each.url.value > after.value)
        .slice(0, max),
    );
  }

  lockedAt(_: WorkspaceId, url: PullRequestUrl): Promise<PullRequest | null> {
    return Promise.resolve(this.at(url.value));
  }

  lockedUnlessBusy(
    _: WorkspaceId,
    url: PullRequestUrl,
  ): Promise<PullRequest | null> {
    return Promise.resolve(
      this.busy.has(url.value)
        ? null
        : (this.touched.get(url.value) ?? this.at(url.value)),
    );
  }

  // As in the database, a new one is stored at its own version, and each save adds one.
  add(pullRequest: PullRequest): Promise<void> {
    return this.write(pullRequest, pullRequest.version);
  }

  save(pullRequest: PullRequest): Promise<void> {
    return this.write(pullRequest, pullRequest.version + 1);
  }

  private write(pullRequest: PullRequest, version: number): Promise<void> {
    if (this.conflicts > 0) {
      this.conflicts -= 1;

      return Promise.reject(
        new PullRequestVersionConflictError(pullRequest.url.value),
      );
    }

    this.writes += 1;
    this.announce(pullRequest);
    this.rows.set(pullRequest.url.value, rehydratedAt(pullRequest, version));

    return Promise.resolve();
  }

  remove(pullRequest: PullRequest): Promise<void> {
    if (this.stuck.has(pullRequest.url.value)) {
      return Promise.reject(new Error('Database went away'));
    }

    this.announce(pullRequest);
    this.rows.delete(pullRequest.url.value);

    return Promise.resolve();
  }

  private announce(pullRequest: PullRequest): void {
    for (const event of pullRequest.pullEvents()) {
      this.events.push(event);
      this.onEvent?.(event);
    }
  }
}

type Sync = Constructed<typeof PullRequestSync>;

export const connectedTo = (workspaceId: WorkspaceId | null): Sync[1] =>
  partial<Sync[1]>({
    connectedWorkspaceOf: () => Promise.resolve(workspaceId),
    lockedConnectedWorkspaceOf: () => Promise.resolve(workspaceId),
  });

export const QUIET = partial<Sync[4]>({
  info: () => undefined,
  warn: () => undefined,
  error: () => undefined,
});

export const syncOver = (
  pullRequests: PullRequestsInMemory,
  now: Date,
  connections = connectedTo(WORKSPACE),
  logger = QUIET,
): PullRequestSync =>
  new PullRequestSync(
    pullRequests,
    connections,
    partial<Sync[2]>({ inTransaction: (work) => work() }),
    { now: () => now, sleep: () => Promise.resolve() },
    logger,
  );
