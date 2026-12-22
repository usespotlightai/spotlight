import { PullRequestsNotPurgedError } from '@github/application/errors/pull-requests-not-purged.error';
import {
  PullRequest,
  type PullRequestClosing,
  type PullRequestComment,
  type PullRequestPushing,
  type PullRequestReopening,
  type PullRequestSnapshot,
} from '@github/domain/aggregates/pull-request.aggregate';
import type { PullRequestRevertMerged } from '@github/domain/events/pull-request-revert-merged.event';
import type { ReviewSaid } from '@github/domain/events/pull-request-review-submitted.event';
import { PullRequestVersionConflictError } from '@github/domain/exceptions/pull-request-version-conflict.error';
import type { GitHubConnectionRepository } from '@github/domain/repositories/github-connection.repository';
import type { PullRequestRepository } from '@github/domain/repositories/pull-request.repository';
import { retentionCutoff } from '@github/domain/services/pull-request-retention';
import {
  lastMergedOf,
  resolvedRevertTarget,
} from '@github/domain/services/revert-convention';
import type { GitHubInstallation } from '@github/domain/value-objects/github-installation.vo';
import type {
  CheckSuiteReport,
  SuiteRerun,
} from '@github/domain/value-objects/head-check-suites.vo';
import type { PullRequestReview } from '@github/domain/value-objects/pull-request-review.vo';
import type { PullRequestThread } from '@github/domain/value-objects/pull-request-thread.vo';
import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import type { LoggerPort } from '@shared-kernel/application/ports/logger.port';
import type { TransactionPort } from '@shared-kernel/application/ports/transaction.port';
import { PullRequestUrl } from '@shared-kernel/domain/value-objects/pull-request-url.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

const ATTEMPTS = 3;

const PURGE_BATCH = 200;

export interface DeliveryOrigin {
  readonly installation: GitHubInstallation;
  readonly workspaceId: WorkspaceId;
}

interface Purging {
  readonly purged: number;
  readonly left: number;
}

const urlOf = (raw: string): PullRequestUrl | undefined => {
  try {
    return PullRequestUrl.of(raw);
  } catch {
    return undefined;
  }
};

export class PullRequestSync {
  constructor(
    private readonly pullRequests: PullRequestRepository,
    private readonly connections: GitHubConnectionRepository,
    private readonly transaction: TransactionPort,
    private readonly clock: ClockPort,
    private readonly logger: LoggerPort,
  ) {}

  updateDetails(
    from: DeliveryOrigin,
    snapshot: PullRequestSnapshot,
  ): Promise<void> {
    return this.changing(from, snapshot.url, snapshot, (known) => known);
  }

  async reviewed(
    from: DeliveryOrigin,
    pullRequest: string,
    snapshot: PullRequestSnapshot | null,
    review: PullRequestReview,
    said: ReviewSaid | null = null,
  ): Promise<void> {
    const url = urlOf(pullRequest);

    if (url) {
      await this.changing(from, url, snapshot, (known) =>
        known.recordReview(review, said),
      );
    }
  }

  async reviewDismissed(
    from: DeliveryOrigin,
    pullRequest: string,
    snapshot: PullRequestSnapshot | null,
    review: number,
  ): Promise<void> {
    const url = urlOf(pullRequest);

    if (url) {
      await this.changing(from, url, snapshot, (known) =>
        known.dismissReview(review),
      );
    }
  }

  async commented(
    from: DeliveryOrigin,
    pullRequest: string,
    snapshot: PullRequestSnapshot | null,
    comment: PullRequestComment,
  ): Promise<void> {
    const url = urlOf(pullRequest);

    if (url) {
      await this.changing(from, url, snapshot, (known) =>
        known.recordComment(comment),
      );
    }
  }

  // The close goes before the snapshot of its delivery, so the close, not the snapshot, announces it.
  async closed(
    from: DeliveryOrigin,
    pullRequest: string,
    snapshot: PullRequestSnapshot | null,
    closing: PullRequestClosing,
  ): Promise<void> {
    const url = urlOf(pullRequest);

    if (url) {
      await this.changing(
        from,
        url,
        null,
        (known) => known.closedBy(closing),
        () =>
          snapshot?.url.equals(url)
            ? PullRequest.fromCloseWebhook(
                from.workspaceId,
                snapshot,
                closing,
                this.clock.now(),
              )
            : null,
      );
    }
  }

  // The reopen goes before the snapshot of its delivery, as a close does, so it is announced once.
  async reopened(
    from: DeliveryOrigin,
    pullRequest: string,
    snapshot: PullRequestSnapshot | null,
    reopening: PullRequestReopening,
  ): Promise<void> {
    const url = urlOf(pullRequest);

    if (url) {
      await this.changing(
        from,
        url,
        null,
        (known) => known.reopenedBy(reopening),
        () =>
          snapshot?.url.equals(url)
            ? (PullRequest.fromWebhook(
                from.workspaceId,
                snapshot,
                this.clock.now(),
              )?.reopenedBy(reopening) ?? null)
            : null,
      );
    }
  }

  async pushed(
    from: DeliveryOrigin,
    snapshot: PullRequestSnapshot | null,
    pullRequest: string,
    pushing: PullRequestPushing,
  ): Promise<void> {
    const url = urlOf(pullRequest);

    if (url) {
      await this.changing(from, url, snapshot, (known) =>
        known.recordPush(pushing),
      );
    }
  }

  async checkSuiteCompleted(
    from: DeliveryOrigin,
    pullRequest: string,
    report: CheckSuiteReport,
  ): Promise<void> {
    const url = urlOf(pullRequest);

    if (url) {
      await this.changing(from, url, null, (known) =>
        known.reportCheckSuite(report),
      );
    }
  }

  async rerunAfterInfrastructureFailure(
    from: DeliveryOrigin,
    pullRequest: string,
    head: string,
    rerun: SuiteRerun,
  ): Promise<void> {
    const url = urlOf(pullRequest);

    if (url) {
      await this.changing(from, url, null, (known) =>
        known.scheduleRerun(head, rerun),
      );
    }
  }

  async threadResolved(
    from: DeliveryOrigin,
    pullRequest: string,
    snapshot: PullRequestSnapshot | null,
    thread: PullRequestThread,
  ): Promise<void> {
    const url = urlOf(pullRequest);

    if (url) {
      await this.changing(from, url, snapshot, (known) =>
        known.resolveThread(thread),
      );
    }
  }

  async revertMerged(event: PullRequestRevertMerged): Promise<void> {
    const revert = event.pullRequest;
    const repository = event.repository;
    const reverts = resolvedRevertTarget(event.reverts);

    await this.retrying(() =>
      this.transaction.inTransaction(async () => {
        const target =
          (reverts.kind === 'number'
            ? lastMergedOf(
                [
                  await this.pullRequests.numbered(
                    event.workspaceId,
                    repository,
                    reverts.number,
                  ),
                ].filter((each) => each !== null),
              )
            : null) ??
          (event.reverts.kind === 'title'
            ? lastMergedOf(
                await this.pullRequests.titled(
                  event.workspaceId,
                  repository,
                  event.reverts.title,
                ),
              )
            : null);

        if (!target) {
          return;
        }

        const reverted = target.recordRevert(revert, event.reason);

        if (reverted !== target) {
          await this.pullRequests.save(reverted);
        }
      }),
    );
  }

  async pastRetention(): Promise<number> {
    const now = this.clock.now();
    let purged = 0;
    let after: PullRequest | null = null;

    for (;;) {
      const candidates = await this.pullRequests.lastUpdatedBefore(
        retentionCutoff(now),
        after,
        PURGE_BATCH,
      );
      const batch = await this.purging(
        candidates,
        (candidate) =>
          this.pullRequests.lockedUnlessBusy(
            candidate.workspaceId,
            candidate.url,
          ),
        (known) => known.isPastRetention(now),
      );
      purged += batch.purged;
      after = candidates[candidates.length - 1] ?? after;

      if (candidates.length < PURGE_BATCH) {
        return purged;
      }
    }
  }

  async uninstalled(workspaceId: WorkspaceId): Promise<number> {
    let purged = 0;
    let left = 0;
    let after: PullRequestUrl | null = null;

    for (;;) {
      const candidates = await this.pullRequests.ofWorkspace(
        workspaceId,
        after,
        PURGE_BATCH,
      );
      const batch = await this.purging(
        candidates,
        (candidate) =>
          this.pullRequests.lockedAt(candidate.workspaceId, candidate.url),
        () => true,
      );
      purged += batch.purged;
      left += batch.left;
      after = candidates[candidates.length - 1]?.url ?? after;

      if (candidates.length < PURGE_BATCH) {
        break;
      }
    }

    if (left > 0) {
      throw new PullRequestsNotPurgedError(left);
    }

    return purged;
  }

  private async purging(
    candidates: readonly PullRequest[],
    locked: (candidate: PullRequest) => Promise<PullRequest | null>,
    purgeable: (pullRequest: PullRequest) => boolean,
  ): Promise<Purging> {
    let purged = 0;
    let left = 0;

    for (const candidate of candidates) {
      try {
        await this.transaction.inTransaction(async () => {
          const current = await locked(candidate);

          if (current && purgeable(current)) {
            await this.pullRequests.remove(current.purge());
            purged += 1;
          }
        });
      } catch (error) {
        left += 1;
        this.logger.error(
          { err: error, pullRequest: candidate.url.value },
          'Purging a pull request',
        );
      }
    }

    return { purged, left };
  }

  private changing(
    from: DeliveryOrigin,
    url: PullRequestUrl,
    snapshot: PullRequestSnapshot | null,
    change: (pullRequest: PullRequest) => PullRequest,
    arriving: (() => PullRequest | null) | null = null,
  ): Promise<void> {
    const matching = snapshot?.url.equals(url) ? snapshot : null;
    const { workspaceId } = from;

    return this.retrying(() =>
      this.transaction.inTransaction(async () => {
        const connectedWorkspace =
          await this.connections.lockedConnectedWorkspaceOf(from.installation);

        if (!connectedWorkspace?.equals(workspaceId)) {
          return;
        }

        const locked = await this.pullRequests.lockedAt(workspaceId, url);

        if (locked) {
          const changed = change(
            matching ? locked.updateFrom(matching) : locked,
          );

          if (changed !== locked) {
            await this.pullRequests.save(changed);
          }
          return;
        }

        if (arriving) {
          const arrived = arriving();

          if (arrived) {
            await this.pullRequests.add(arrived);
          }
          return;
        }

        const first = matching
          ? PullRequest.firstShownBy(workspaceId, matching, this.clock.now())
          : null;

        if (first) {
          await this.pullRequests.add(change(first));
        }
      }),
    );
  }

  private async retrying(attempt: () => Promise<void>): Promise<void> {
    for (let left = ATTEMPTS; ; left -= 1) {
      try {
        await attempt();
        return;
      } catch (error) {
        if (!(error instanceof PullRequestVersionConflictError) || left <= 1) {
          throw error;
        }
      }
    }
  }
}
