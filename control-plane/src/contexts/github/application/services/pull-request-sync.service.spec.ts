import { PullRequestsNotPurgedError } from '@github/application/errors/pull-requests-not-purged.error';
import { PullRequestSync } from '@github/application/services/pull-request-sync.service';
import { GitHubConnection } from '@github/domain/aggregates/github-connection.aggregate';
import {
  PullRequest,
  type PullRequestSnapshot,
} from '@github/domain/aggregates/pull-request.aggregate';
import { PullRequestRevertMerged } from '@github/domain/events/pull-request-revert-merged.event';
import { PullRequestVersionConflictError } from '@github/domain/exceptions/pull-request-version-conflict.error';
import type { GitHubConnectionRepository } from '@github/domain/repositories/github-connection.repository';
import type { PullRequestRepository } from '@github/domain/repositories/pull-request.repository';
import { GitHubInstallation } from '@github/domain/value-objects/github-installation.vo';
import { PullRequestReview } from '@github/domain/value-objects/pull-request-review.vo';
import { PullRequestThread } from '@github/domain/value-objects/pull-request-thread.vo';
import type { DomainEvent } from '@shared-kernel/domain/events/domain-event';
import { PullRequestUrl } from '@shared-kernel/domain/value-objects/pull-request-url.vo';
import { Repository } from '@shared-kernel/domain/value-objects/repository.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { describe, expect, it } from 'vitest';

const WORKSPACE = WorkspaceId.of('ws_1');
const INSTALLATION = GitHubInstallation.of('42');
const FROM = { installation: INSTALLATION, workspaceId: WORKSPACE };
const NOW = new Date('2027-06-01T00:00:00Z');
const DAY = 24 * 60 * 60 * 1000;

const urlOf = (number: number) =>
  PullRequestUrl.of(`https://github.com/acme/api/pull/${number}`);

const snapshotOf = (
  number: number,
  over: Partial<PullRequestSnapshot> = {},
): PullRequestSnapshot => ({
  url: urlOf(number),
  repository: Repository.of('acme/api'),
  number,
  title: `Change ${number}`,
  body: null,
  author: 'ada',
  authorIsBot: false,
  base: null,
  branch: null,
  size: null,
  openedAt: new Date('2026-09-20T08:00:00Z'),
  draft: false,
  markedReadyAt: null,
  markedDraftAt: null,
  state: 'open',
  closedAt: null,
  updatedAt: new Date(NOW.getTime() - DAY),
  gitHubId: null,
  mergeCommit: null,
  ...over,
});

class PullRequestsInMemory implements PullRequestRepository {
  readonly rows = new Map<string, PullRequest>();
  readonly dispatched: DomainEvent[] = [];
  collisions = 0;

  private at(_: WorkspaceId, url: PullRequestUrl) {
    return this.rows.get(url.value) ?? null;
  }

  async numbered(_: WorkspaceId, __: Repository, number: number) {
    return (
      [...this.rows.values()].find((each) => each.number === number) ?? null
    );
  }

  async titled(_: WorkspaceId, __: Repository, title: string) {
    return [...this.rows.values()].filter((each) => each.title === title);
  }

  async openInto() {
    return [...this.rows.values()].filter((each) => each.state === 'open');
  }

  async lastUpdatedBefore(
    before: Date,
    after: PullRequest | null,
    max: number,
  ) {
    return [...this.rows.values()]
      .filter(
        (each) =>
          (each.closedAt ?? each.updatedAt).getTime() < before.getTime(),
      )
      .sort(
        (a, b) =>
          a.updatedAt.getTime() - b.updatedAt.getTime() ||
          a.url.value.localeCompare(b.url.value),
      )
      .filter(
        (each) =>
          !after ||
          each.updatedAt.getTime() > after.updatedAt.getTime() ||
          (each.updatedAt.getTime() === after.updatedAt.getTime() &&
            each.url.value > after.url.value),
      )
      .slice(0, max);
  }

  async withMergeabilityDueBy(now: Date, max: number) {
    return [...this.rows.values()]
      .filter((each) => each.mergeabilityDue?.isDueBy(now) === true)
      .slice(0, max);
  }

  async withInfrastructureRerunsDueBy(now: Date, max: number) {
    return [...this.rows.values()]
      .filter((each) => each.dueReruns(now).length > 0)
      .slice(0, max);
  }

  async ofWorkspace(
    workspaceId: WorkspaceId,
    after: PullRequestUrl | null,
    max: number,
  ) {
    return [...this.rows.values()]
      .filter((each) => each.workspaceId.equals(workspaceId))
      .sort((a, b) => a.url.value.localeCompare(b.url.value))
      .filter((each) => !after || each.url.value > after.value)
      .slice(0, max);
  }

  async lockedAt(workspaceId: WorkspaceId, url: PullRequestUrl) {
    return this.at(workspaceId, url);
  }

  async lockedUnlessBusy(workspaceId: WorkspaceId, url: PullRequestUrl) {
    return this.at(workspaceId, url);
  }

  async add(pullRequest: PullRequest) {
    if (this.rows.has(pullRequest.url.value)) {
      throw new PullRequestVersionConflictError(pullRequest.url.value);
    }
    this.stored(pullRequest);
  }

  async save(pullRequest: PullRequest) {
    if (this.collisions > 0) {
      this.collisions -= 1;
      throw new PullRequestVersionConflictError(pullRequest.url.value);
    }
    if (this.rows.get(pullRequest.url.value)?.version !== pullRequest.version) {
      throw new PullRequestVersionConflictError(pullRequest.url.value);
    }
    this.stored(pullRequest);
  }

  async remove(pullRequest: PullRequest) {
    this.rows.delete(pullRequest.url.value);
    this.dispatched.push(...pullRequest.pullEvents());
  }

  private stored(pullRequest: PullRequest) {
    this.dispatched.push(...pullRequest.pullEvents());
    this.rows.set(
      pullRequest.url.value,
      PullRequest.rehydrate({
        workspaceId: pullRequest.workspaceId,
        url: pullRequest.url,
        repository: pullRequest.repository,
        number: pullRequest.number,
        title: pullRequest.title,
        author: pullRequest.author,
        authorIsBot: pullRequest.authorIsBot,
        branch: pullRequest.branch,
        size: pullRequest.size,
        openedAt: pullRequest.openedAt,
        draft: pullRequest.draft,
        readyForReviewAt: pullRequest.readyForReviewAt,
        draftPeriods: pullRequest.draftPeriods,
        stage: pullRequest.stage,
        updatedAt: pullRequest.updatedAt,
        stateAt: pullRequest.stateAt,
        reverts: pullRequest.reverts,
        revertReason: pullRequest.revertReason,
        reviews: pullRequest.reviews,
        dismissedReviews: pullRequest.dismissedReviews,
        comments: pullRequest.comments,
        deletedComments: pullRequest.deletedComments,
        botComments: pullRequest.botComments,
        threads: pullRequest.threads,
        revertedBy: pullRequest.revertedBy,
        revertedBecause: pullRequest.revertedBecause,
        mergeable: pullRequest.mergeable,
        headChecks: pullRequest.headChecks,
        version: pullRequest.version + 1,
      }),
    );
  }
}

class ConnectionsInMemory implements GitHubConnectionRepository {
  connection = GitHubConnection.rehydrate({
    workspaceId: WORKSPACE,
    installation: INSTALLATION,
    version: 1,
  });
  readonly dispatched: DomainEvent[] = [];

  async of() {
    return this.connection;
  }

  async connectedWorkspaceOf(installation: GitHubInstallation) {
    return this.connection.installation?.equals(installation)
      ? this.connection.workspaceId
      : null;
  }

  async lockedConnectedWorkspaceOf(installation: GitHubInstallation) {
    return this.connectedWorkspaceOf(installation);
  }

  async save(connection: GitHubConnection) {
    this.dispatched.push(...connection.pullEvents());
    this.connection = connection;
  }
}

const syncAt = (
  now: Date,
  pullRequests = new PullRequestsInMemory(),
  connections = new ConnectionsInMemory(),
) => {
  const logged: string[] = [];

  return {
    pullRequests,
    connections,
    logged,
    service: new PullRequestSync(
      pullRequests,
      connections,
      { inTransaction: (work) => work() },
      { now: () => now, sleep: async () => {} },
      {
        debug: () => {},
        info: () => {},
        warn: () => {},
        error: (_, message) => logged.push(message),
      },
    ),
  };
};

const sync = () => syncAt(NOW);

describe('PullRequestSync', () => {
  it('records a pull request no task owns the first time it receives it', async () => {
    const { service, pullRequests } = sync();

    await service.updateDetails(FROM, snapshotOf(7));

    expect(pullRequests.rows.get(urlOf(7).value)?.title).toBe('Change 7');
    expect(pullRequests.dispatched.map((each) => each.kind)).toEqual([
      'pull-request.updated',
    ]);
  });

  it('records a pull request first received through a review on it', async () => {
    const { service, pullRequests } = sync();

    await service.reviewed(
      FROM,
      urlOf(7).value,
      snapshotOf(7),
      PullRequestReview.of({
        id: 1,
        state: 'approved',
        login: 'grace',
        byBot: false,
        at: new Date('2026-09-20T09:00:00Z'),
      }),
    );

    expect(
      pullRequests.rows.get(urlOf(7).value)?.reviews.map((each) => each.id),
    ).toEqual([1]);
  });

  it('waits to learn what a pull request is before it syncs a review comment on it', async () => {
    const { service, pullRequests } = sync();

    await service.commented(FROM, urlOf(7).value, null, {
      id: 1,
      on: 'line',
      action: 'created',
      login: 'grace',
      inReplyToId: null,
      byBot: false,
      details: null,
    });

    expect(pullRequests.rows.size).toBe(0);
  });

  it('tries again where the record changed under it', async () => {
    const { service, pullRequests } = sync();
    await service.updateDetails(FROM, snapshotOf(7));
    pullRequests.collisions = 1;

    await service.commented(FROM, urlOf(7).value, null, {
      id: 1,
      on: 'line',
      action: 'created',
      login: 'grace',
      inReplyToId: null,
      byBot: false,
      details: null,
    });

    expect(pullRequests.rows.get(urlOf(7).value)?.comments).toEqual([1]);
  });

  it('keeps what a completed check suite says of the head of a pull request it has, and nothing of one it does not', async () => {
    const { service, pullRequests } = sync();
    await service.updateDetails(FROM, snapshotOf(7));
    const suite = {
      id: 42,
      head: 'a'.repeat(40),
      app: 'GitHub Actions',
      conclusion: 'failure',
      completedAt: new Date('2026-11-30T22:11:59Z'),
    };

    await service.checkSuiteCompleted(FROM, urlOf(7).value, suite);
    await service.checkSuiteCompleted(FROM, urlOf(8).value, suite);

    expect(pullRequests.rows.get(urlOf(7).value)?.headChecks?.state).toBe(
      'failing',
    );
    expect(pullRequests.rows.has(urlOf(8).value)).toBe(false);
  });

  it('keeps a rerun of checks that failed on GitHub on a pull request it has, and on no other', async () => {
    const { service, pullRequests } = sync();
    await service.updateDetails(FROM, snapshotOf(7));
    const rerun = {
      suite: 42,
      runs: [7],
      checks: ['api / test'],
      failedAt: NOW,
      dueAt: new Date(NOW.getTime() + 60_000),
    };

    await service.rerunAfterInfrastructureFailure(
      FROM,
      urlOf(7).value,
      'a'.repeat(40),
      rerun,
    );
    await service.rerunAfterInfrastructureFailure(
      FROM,
      urlOf(8).value,
      'a'.repeat(40),
      rerun,
    );

    expect(
      pullRequests.rows.get(urlOf(7).value)?.dueReruns(rerun.dueAt),
    ).toEqual([{ ...rerun, requestedAt: null }]);
    expect(pullRequests.rows.has(urlOf(8).value)).toBe(false);
  });

  it('records a review thread resolved on a pull request it has', async () => {
    const { service, pullRequests } = sync();
    await service.updateDetails(FROM, snapshotOf(7));

    await service.threadResolved(
      FROM,
      urlOf(7).value,
      snapshotOf(7),
      PullRequestThread.of({
        id: 'PRRT_1',
        firstCommentId: 10,
        login: 'coderabbitai[bot]',
        byBot: true,
        resolved: true,
      }),
    );

    expect(pullRequests.rows.get(urlOf(7).value)?.threads).toEqual([
      {
        id: 'PRRT_1',
        firstCommentId: 10,
        login: 'coderabbitai[bot]',
        byBot: true,
        resolved: true,
      },
    ]);
  });

  it('marks the pull request a merged revert names by number reverted', async () => {
    const { service, pullRequests } = sync();
    await service.updateDetails(
      FROM,
      snapshotOf(7, { state: 'merged', closedAt: new Date('2027-05-30Z') }),
    );

    await service.revertMerged(
      new PullRequestRevertMerged(
        WORKSPACE,
        urlOf(9),
        Repository.of('acme/api'),
        { kind: 'number', number: 7 },
        'It broke the nightly build.',
        null,
      ),
    );

    expect(pullRequests.rows.get(urlOf(7).value)?.revertedBy).toEqual(urlOf(9));
    expect(pullRequests.rows.get(urlOf(7).value)?.revertedBecause).toBe(
      'It broke the nightly build.',
    );
  });

  it('marks the last merged pull request of a reverted title reverted', async () => {
    const { service, pullRequests } = sync();
    await service.updateDetails(
      FROM,
      snapshotOf(7, { state: 'merged', closedAt: new Date('2027-05-30Z') }),
    );

    await service.revertMerged(
      new PullRequestRevertMerged(
        WORKSPACE,
        urlOf(9),
        Repository.of('acme/api'),
        { kind: 'title', title: 'Change 7' },
        null,
        null,
      ),
    );

    expect(pullRequests.rows.get(urlOf(7).value)?.revertedBy).toEqual(urlOf(9));
  });

  it('marks the pull request named by the squash commit a revert quotes reverted, though its own title differs', async () => {
    const { service, pullRequests } = sync();
    await service.updateDetails(
      FROM,
      snapshotOf(7, { state: 'merged', closedAt: new Date('2027-05-30Z') }),
    );

    await service.revertMerged(
      new PullRequestRevertMerged(
        WORKSPACE,
        urlOf(9),
        Repository.of('acme/api'),
        { kind: 'title', title: 'docs: glossary check (#7)' },
        null,
        null,
      ),
    );

    expect(pullRequests.rows.get(urlOf(7).value)?.revertedBy).toEqual(urlOf(9));
  });

  it('falls back to the quoted title where no pull request has the number it ends with', async () => {
    const { service, pullRequests } = sync();
    await service.updateDetails(
      FROM,
      snapshotOf(7, {
        state: 'merged',
        title: 'Fix the crash (#120)',
        closedAt: new Date('2027-05-30Z'),
      }),
    );

    await service.revertMerged(
      new PullRequestRevertMerged(
        WORKSPACE,
        urlOf(9),
        Repository.of('acme/api'),
        { kind: 'title', title: 'Fix the crash (#120)' },
        null,
        null,
      ),
    );

    expect(pullRequests.rows.get(urlOf(7).value)?.revertedBy).toEqual(urlOf(9));
  });

  it('does not take an unmerged pull request for the one a quoted title numbers', async () => {
    const { service, pullRequests } = sync();
    await service.updateDetails(FROM, snapshotOf(120));
    await service.updateDetails(
      FROM,
      snapshotOf(7, {
        state: 'merged',
        title: 'Fix the flaky test (#120)',
        closedAt: new Date('2027-05-30Z'),
      }),
    );

    await service.revertMerged(
      new PullRequestRevertMerged(
        WORKSPACE,
        urlOf(9),
        Repository.of('acme/api'),
        { kind: 'title', title: 'Fix the flaky test (#120)' },
        null,
        null,
      ),
    );

    expect(pullRequests.rows.get(urlOf(120).value)?.revertedBy).toBeNull();
    expect(pullRequests.rows.get(urlOf(7).value)?.revertedBy).toEqual(urlOf(9));
  });

  it('purges pull requests past retention, and keeps the rest', async () => {
    const { service, pullRequests } = sync();
    await service.updateDetails(
      FROM,
      snapshotOf(7, {
        state: 'merged',
        closedAt: new Date(NOW.getTime() - 170 * DAY),
      }),
    );
    await service.updateDetails(
      FROM,
      snapshotOf(8, {
        state: 'closed',
        closedAt: new Date(NOW.getTime() - 160 * DAY),
      }),
    );
    await service.updateDetails(FROM, snapshotOf(9));
    const later = syncAt(
      new Date(NOW.getTime() + 11 * DAY),
      pullRequests,
    ).service;

    expect(await later.pastRetention()).toBe(1);
    expect([...pullRequests.rows.keys()]).toEqual([
      urlOf(8).value,
      urlOf(9).value,
    ]);
    expect(
      pullRequests.dispatched[pullRequests.dispatched.length - 1],
    ).toMatchObject({
      kind: 'pull-request.purged',
      pullRequest: urlOf(7),
    });
  });

  it('does not record what GitHub says of a pull request already past retention', async () => {
    const { service, pullRequests } = sync();

    await service.updateDetails(
      FROM,
      snapshotOf(7, {
        state: 'merged',
        closedAt: new Date(NOW.getTime() - 181 * DAY),
        updatedAt: NOW,
      }),
    );

    expect(pullRequests.rows.size).toBe(0);
  });

  it('purges every pull request of a workspace whose GitHub App was uninstalled', async () => {
    const { service, pullRequests } = sync();
    await service.updateDetails(FROM, snapshotOf(7));
    await service.updateDetails(FROM, snapshotOf(8));

    expect(await service.uninstalled(WORKSPACE)).toBe(2);
    expect(pullRequests.rows.size).toBe(0);
    expect(
      pullRequests.dispatched.filter(
        (each) => each.kind === 'pull-request.purged',
      ),
    ).toHaveLength(2);
  });

  it('keeps purging the rest where one pull request cannot be purged', async () => {
    const { service, pullRequests } = sync();
    await service.updateDetails(
      FROM,
      snapshotOf(7, { updatedAt: new Date(NOW.getTime() - 170 * DAY) }),
    );
    await service.updateDetails(
      FROM,
      snapshotOf(8, { updatedAt: new Date(NOW.getTime() - 170 * DAY) }),
    );
    const failing = Object.assign(pullRequests, {
      remove: async (pullRequest: PullRequest) => {
        if (pullRequest.number === 7) {
          throw new Error('Database went away');
        }
        pullRequests.rows.delete(pullRequest.url.value);
      },
    });
    const { service: later, logged } = syncAt(
      new Date(NOW.getTime() + 11 * DAY),
      failing,
    );

    expect(await later.pastRetention()).toBe(1);
    expect([...pullRequests.rows.keys()]).toEqual([urlOf(7).value]);
    expect(logged).toHaveLength(1);
  });

  it('applies what a review says of its pull request along with the review', async () => {
    const { service, pullRequests } = sync();
    await service.updateDetails(FROM, snapshotOf(7));

    await service.reviewed(
      FROM,
      urlOf(7).value,
      snapshotOf(7, { title: 'Renamed', updatedAt: NOW }),
      PullRequestReview.of({
        id: 1,
        state: 'approved',
        login: 'grace',
        byBot: false,
        at: NOW,
      }),
    );

    expect(pullRequests.rows.get(urlOf(7).value)).toMatchObject({
      title: 'Renamed',
    });
    expect(pullRequests.rows.get(urlOf(7).value)?.reviews).toHaveLength(1);
  });

  it('announces a merge once, as reconciled, when a review shows it after the webhook of the merge never came', async () => {
    const { service, pullRequests } = sync();
    const mergedAt = new Date(NOW.getTime() - 60_000);
    await service.updateDetails(FROM, snapshotOf(7));

    await service.reviewed(
      FROM,
      urlOf(7).value,
      snapshotOf(7, {
        state: 'merged',
        closedAt: mergedAt,
        updatedAt: NOW,
        gitHubId: 707,
        mergeCommit: 'c'.repeat(40),
      }),
      PullRequestReview.of({
        id: 1,
        state: 'approved',
        login: 'grace',
        byBot: false,
        at: NOW,
      }),
    );
    await service.closed(FROM, urlOf(7).value, null, {
      repository: Repository.of('acme/api'),
      gitHubId: 707,
      merge: { commit: 'c'.repeat(40) },
      closedAt: mergedAt,
    });

    expect(pullRequests.rows.get(urlOf(7).value)?.state).toBe('merged');
    expect(
      pullRequests.dispatched.filter(
        (each) => each.kind === 'pull-request.closed',
      ),
    ).toEqual([expect.objectContaining({ gitHubId: 707, reconciled: true })]);
  });

  it('takes in a pull request it first hears of by its close, and announces the close', async () => {
    const { service, pullRequests } = sync();
    const mergedAt = new Date(NOW.getTime() - 60_000);
    const closing = {
      repository: Repository.of('acme/api'),
      gitHubId: 707,
      merge: { commit: 'c'.repeat(40) },
      closedAt: mergedAt,
    };
    const snapshot = snapshotOf(7, {
      state: 'merged',
      closedAt: mergedAt,
      updatedAt: mergedAt,
      gitHubId: 707,
      mergeCommit: 'c'.repeat(40),
    });

    await service.closed(FROM, urlOf(7).value, snapshot, closing);
    await service.updateDetails(FROM, snapshot);

    expect(pullRequests.rows.get(urlOf(7).value)?.state).toBe('merged');
    expect(
      pullRequests.dispatched.filter(
        (each) => each.kind === 'pull-request.closed',
      ),
    ).toEqual([expect.objectContaining({ gitHubId: 707, reconciled: false })]);
  });

  it('records a dismissed review as dismissed', async () => {
    const { service, pullRequests } = sync();
    await service.reviewed(
      FROM,
      urlOf(7).value,
      snapshotOf(7),
      PullRequestReview.of({
        id: 1,
        state: 'changes-requested',
        login: 'grace',
        byBot: false,
        at: NOW,
      }),
    );

    await service.reviewDismissed(FROM, urlOf(7).value, snapshotOf(7), 1);

    expect(pullRequests.rows.get(urlOf(7).value)?.dismissedReviews).toEqual([
      1,
    ]);
  });
  it("fails purging a removed installation's pull requests where one could not be purged, after purging the rest", async () => {
    const { service, pullRequests } = sync();
    await service.updateDetails(FROM, snapshotOf(7));
    await service.updateDetails(FROM, snapshotOf(8));
    Object.assign(pullRequests, {
      remove: async (pullRequest: PullRequest) => {
        if (pullRequest.number === 7) {
          throw new Error('Database went away');
        }
        pullRequests.rows.delete(pullRequest.url.value);
      },
    });

    await expect(service.uninstalled(WORKSPACE)).rejects.toBeInstanceOf(
      PullRequestsNotPurgedError,
    );
    expect([...pullRequests.rows.keys()]).toEqual([urlOf(7).value]);
  });

  it('purges past retention beyond a full batch that could not be purged', async () => {
    const pullRequests = new PullRequestsInMemory();
    const { service } = syncAt(NOW, pullRequests);
    for (let number = 1; number <= 201; number += 1) {
      await service.updateDetails(
        FROM,
        snapshotOf(number, {
          updatedAt: new Date(NOW.getTime() - 170 * DAY + number),
        }),
      );
    }
    Object.assign(pullRequests, {
      remove: async (pullRequest: PullRequest) => {
        if (pullRequest.number <= 200) {
          throw new Error('Database went away');
        }
        pullRequests.rows.delete(pullRequest.url.value);
      },
    });

    const later = syncAt(
      new Date(NOW.getTime() + 11 * DAY),
      pullRequests,
    ).service;

    expect(await later.pastRetention()).toBe(1);
    expect(pullRequests.rows.has(urlOf(201).value)).toBe(false);
  });

  it('records nothing once the workspace no longer has the installation the delivery came through', async () => {
    const { service, pullRequests, connections } = sync();
    await connections.save(connections.connection.disconnectFrom(INSTALLATION));

    await service.updateDetails(FROM, snapshotOf(7));

    expect(pullRequests.rows.size).toBe(0);
  });
});
