import { PullRequest } from '@github/domain/aggregates/pull-request.aggregate';
import { PullRequestVersionConflictError } from '@github/domain/exceptions/pull-request-version-conflict.error';
import type {
  PullRequestPlace,
  PullRequestRepository,
} from '@github/domain/repositories/pull-request.repository';
import { BotComment } from '@github/domain/value-objects/bot-comment.vo';
import { DraftPeriod } from '@github/domain/value-objects/draft-period.vo';
import { MergeabilityDue } from '@github/domain/value-objects/mergeability-due.vo';
import { PullRequestReview } from '@github/domain/value-objects/pull-request-review.vo';
import { PullRequestThread } from '@github/domain/value-objects/pull-request-thread.vo';
import {
  headChecksOf,
  storedHeadChecksOf,
} from '@github/infrastructure/persistence/drizzle/mappers/head-checks.mapper';
import { pullRequestStageOf } from '@github/infrastructure/persistence/drizzle/mappers/pull-request-stage.mapper';
import {
  githubPullRequest,
  type StoredBotComment,
  type StoredReview,
  type StoredThread,
} from '@github/infrastructure/persistence/drizzle/schemas/pull-request.schema';
import { Inject, Injectable } from '@nestjs/common';
import { DrizzleContext } from '@platform/persistence/drizzle/drizzle.context';
import { notInList } from '@platform/persistence/drizzle/in-list';
import {
  DOMAIN_EVENT_DISPATCHER,
  type DomainEventDispatcher,
} from '@shared-kernel/application/ports/domain-event-dispatcher.port';
import { firstOf } from '@shared-kernel/domain/item-at';
import { nonEmpty } from '@shared-kernel/domain/non-empty';
import { PullRequestUrl } from '@shared-kernel/domain/value-objects/pull-request-url.vo';
import { Repository } from '@shared-kernel/domain/value-objects/repository.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { and, asc, eq, gt, isNull, lt, lte, ne, or, sql } from 'drizzle-orm';

type PullRequestRow = typeof githubPullRequest.$inferSelect;

const toPullRequest = (row: PullRequestRow): PullRequest =>
  PullRequest.rehydrate({
    workspaceId: WorkspaceId.of(row.workspaceId),
    url: PullRequestUrl.of(row.url),
    repository: Repository.of(row.repository),
    number: row.number,
    title: row.title,
    author: row.author,
    authorIsBot: row.authorIsBot,
    branch: row.branch,
    size:
      row.additions !== null &&
      row.deletions !== null &&
      row.changedFiles !== null
        ? {
            additions: row.additions,
            deletions: row.deletions,
            changedFiles: row.changedFiles,
          }
        : null,
    openedAt: row.openedAt,
    draft: row.draft,
    readyForReviewAt: row.readyForReviewAt,
    draftPeriods: row.draftPeriods.map((each) =>
      DraftPeriod.of({
        from: new Date(each.from),
        to: nonEmpty(each.to) ? new Date(each.to) : null,
      }),
    ),
    stage: pullRequestStageOf(row),
    updatedAt: row.updatedAt,
    stateAt: row.stateAt,
    reverts: row.reverts,
    revertReason: row.revertReason,
    reviews: row.reviews.map((each) =>
      PullRequestReview.of({
        ...each,
        at: nonEmpty(each.at) ? new Date(each.at) : null,
      }),
    ),
    dismissedReviews: row.dismissedReviews,
    comments: row.comments,
    deletedComments: row.deletedComments,
    botComments: row.botComments.map((each) => BotComment.of(each)),
    threads: row.threads.map((each) => PullRequestThread.of(each)),
    revertedBy: nonEmpty(row.revertedBy)
      ? PullRequestUrl.of(row.revertedBy)
      : null,
    revertedBecause: row.revertedBecause,
    mergeable: row.mergeable,
    base: row.base,
    mergeabilityDue: row.mergeabilityDueAt
      ? MergeabilityDue.rehydrate({
          at: row.mergeabilityDueAt,
          unknownReads: row.mergeabilityUnknownReads,
        })
      : null,
    headChecks: headChecksOf(row.headChecks),
    version: row.version,
  });

const columnsOf = (pullRequest: PullRequest) => ({
  repository: pullRequest.repository.value,
  number: pullRequest.number,
  title: pullRequest.title,
  author: pullRequest.author,
  authorIsBot: pullRequest.authorIsBot,
  branch: pullRequest.branch,
  additions: pullRequest.size?.additions ?? null,
  deletions: pullRequest.size?.deletions ?? null,
  changedFiles: pullRequest.size?.changedFiles ?? null,
  openedAt: pullRequest.openedAt,
  draft: pullRequest.draft,
  readyForReviewAt: pullRequest.readyForReviewAt,
  draftPeriods: pullRequest.draftPeriods.map((each) => ({
    from: each.from.toISOString(),
    to: each.to?.toISOString() ?? null,
  })),
  state: pullRequest.state,
  closedAt: pullRequest.closedAt,
  updatedAt: pullRequest.updatedAt,
  reverts: pullRequest.reverts,
  stateAt: pullRequest.stateAt,
  revertReason: pullRequest.revertReason,
  reviews: pullRequest.reviews.map((each): StoredReview => ({
    id: each.id,
    state: each.state,
    login: each.login,
    byBot: each.byBot,
    at: each.at?.toISOString() ?? null,
  })),
  dismissedReviews: [...pullRequest.dismissedReviews],
  comments: [...pullRequest.comments],
  deletedComments: [...pullRequest.deletedComments],
  botComments: pullRequest.botComments.map((each): StoredBotComment => ({
    id: each.id,
    on: each.on,
    login: each.login,
    opensThread: each.opensThread,
    deleted: each.deleted,
  })),
  threads: pullRequest.threads.map((each): StoredThread => ({
    id: each.id,
    firstCommentId: each.firstCommentId,
    login: each.login,
    byBot: each.byBot,
    resolved: each.resolved,
  })),
  revertedBy: pullRequest.revertedBy?.value ?? null,
  revertedBecause: pullRequest.revertedBecause,
  mergeable: pullRequest.mergeable,
  base: pullRequest.base,
  mergeabilityDueAt: pullRequest.mergeabilityDue?.at ?? null,
  mergeabilityUnknownReads: pullRequest.mergeabilityDue?.unknownReads ?? 0,
  headChecks: storedHeadChecksOf(pullRequest.headChecks),
});

const at = (workspaceId: WorkspaceId, url: PullRequestUrl) =>
  and(
    eq(githubPullRequest.workspaceId, workspaceId.value),
    eq(githubPullRequest.url, url.value),
  );

const pastOf = (after: PullRequest) =>
  or(
    gt(githubPullRequest.updatedAt, after.updatedAt),
    and(
      eq(githubPullRequest.updatedAt, after.updatedAt),
      gt(githubPullRequest.workspaceId, after.workspaceId.value),
    ),
    and(
      eq(githubPullRequest.updatedAt, after.updatedAt),
      eq(githubPullRequest.workspaceId, after.workspaceId.value),
      gt(githubPullRequest.url, after.url.value),
    ),
  );

@Injectable()
export class DrizzlePullRequests implements PullRequestRepository {
  constructor(
    private readonly context: DrizzleContext,
    @Inject(DOMAIN_EVENT_DISPATCHER)
    private readonly events: DomainEventDispatcher,
  ) {}

  async numbered(
    workspaceId: WorkspaceId,
    repository: Repository,
    number: number,
  ): Promise<PullRequest | null> {
    const row = firstOf(
      await this.context.db
        .select()
        .from(githubPullRequest)
        .where(
          and(
            eq(githubPullRequest.workspaceId, workspaceId.value),
            eq(githubPullRequest.repository, repository.value),
            eq(githubPullRequest.number, number),
          ),
        )
        .limit(1),
    );

    return row ? toPullRequest(row) : null;
  }

  async titled(
    workspaceId: WorkspaceId,
    repository: Repository,
    title: string,
  ): Promise<readonly PullRequest[]> {
    const rows = await this.context.db
      .select()
      .from(githubPullRequest)
      .where(
        and(
          eq(githubPullRequest.workspaceId, workspaceId.value),
          eq(githubPullRequest.repository, repository.value),
          eq(githubPullRequest.title, title),
        ),
      );

    return rows.map(toPullRequest);
  }

  async openInto(
    workspaceId: WorkspaceId,
    repository: Repository,
    branch: string,
    defaultBranch: string | null,
  ): Promise<readonly PullRequest[]> {
    const rows = await this.context.db
      .select()
      .from(githubPullRequest)
      .where(
        and(
          eq(githubPullRequest.workspaceId, workspaceId.value),
          eq(githubPullRequest.repository, repository.value.toLowerCase()),
          eq(githubPullRequest.state, 'open'),
          branch === defaultBranch
            ? or(
                eq(githubPullRequest.base, branch),
                isNull(githubPullRequest.base),
              )
            : eq(githubPullRequest.base, branch),
        ),
      );

    return rows.map(toPullRequest);
  }

  async withMergeabilityDueBy(
    now: Date,
    max: number,
  ): Promise<readonly PullRequest[]> {
    const rows = await this.context.db
      .select()
      .from(githubPullRequest)
      .where(
        and(
          eq(githubPullRequest.state, 'open'),
          lte(githubPullRequest.mergeabilityDueAt, now),
        ),
      )
      .orderBy(asc(githubPullRequest.mergeabilityDueAt))
      .limit(max);

    return rows.map(toPullRequest);
  }

  async withInfrastructureRerunsDueBy(
    now: Date,
    max: number,
    except: readonly PullRequestPlace[],
  ): Promise<readonly PullRequestPlace[]> {
    const rows = await this.context.db
      .select({
        workspaceId: githubPullRequest.workspaceId,
        url: githubPullRequest.url,
      })
      .from(githubPullRequest)
      .where(
        and(
          eq(githubPullRequest.state, 'open'),
          sql`jsonb_path_exists(${githubPullRequest.headChecks}, '$.reruns[*] ? (@.dueAt <= $now && !exists(@.requestedAt))', jsonb_build_object('now', ${now.toISOString()}::text))`,
          notInList(
            sql`${githubPullRequest.workspaceId} || ' ' || ${githubPullRequest.url}`,
            except.map((each) => `${each.workspaceId.value} ${each.url.value}`),
          ),
        ),
      )
      .orderBy(asc(githubPullRequest.workspaceId), asc(githubPullRequest.url))
      .limit(max);

    return rows.map((each) => ({
      workspaceId: WorkspaceId.of(each.workspaceId),
      url: PullRequestUrl.of(each.url),
    }));
  }

  async lastUpdatedBefore(
    before: Date,
    after: PullRequest | null,
    max: number,
  ): Promise<readonly PullRequest[]> {
    const rows = await this.context.db
      .select()
      .from(githubPullRequest)
      .where(
        and(
          or(
            and(
              ne(githubPullRequest.state, 'open'),
              lt(githubPullRequest.closedAt, before),
            ),
            and(
              eq(githubPullRequest.state, 'open'),
              lt(githubPullRequest.updatedAt, before),
            ),
          ),
          after ? pastOf(after) : undefined,
        ),
      )
      .orderBy(
        asc(githubPullRequest.updatedAt),
        asc(githubPullRequest.workspaceId),
        asc(githubPullRequest.url),
      )
      .limit(max);

    return rows.map(toPullRequest);
  }

  async ofWorkspace(
    workspaceId: WorkspaceId,
    after: PullRequestUrl | null,
    max: number,
  ): Promise<readonly PullRequest[]> {
    const rows = await this.context.db
      .select()
      .from(githubPullRequest)
      .where(
        and(
          eq(githubPullRequest.workspaceId, workspaceId.value),
          after ? gt(githubPullRequest.url, after.value) : undefined,
        ),
      )
      .orderBy(asc(githubPullRequest.url))
      .limit(max);

    return rows.map(toPullRequest);
  }

  async lockedAt(
    workspaceId: WorkspaceId,
    url: PullRequestUrl,
  ): Promise<PullRequest | null> {
    const row = firstOf(
      await this.context.db
        .select()
        .from(githubPullRequest)
        .where(at(workspaceId, url))
        .limit(1)
        .for('update'),
    );

    return row ? toPullRequest(row) : null;
  }

  async lockedUnlessBusy(
    workspaceId: WorkspaceId,
    url: PullRequestUrl,
  ): Promise<PullRequest | null> {
    const row = firstOf(
      await this.context.db
        .select()
        .from(githubPullRequest)
        .where(at(workspaceId, url))
        .limit(1)
        .for('update', { skipLocked: true }),
    );

    return row ? toPullRequest(row) : null;
  }

  async add(added: PullRequest): Promise<void> {
    await this.context.inTransaction(async () => {
      const written = await this.context.db
        .insert(githubPullRequest)
        .values({
          workspaceId: added.workspaceId.value,
          url: added.url.value,
          version: added.version,
          ...columnsOf(added),
        })
        .onConflictDoNothing()
        .returning({ url: githubPullRequest.url });

      if (written.length === 0) {
        throw new PullRequestVersionConflictError(added.url.value);
      }

      await this.events.dispatch(added.pullEvents());
    });
  }

  async save(saved: PullRequest): Promise<void> {
    await this.context.inTransaction(async () => {
      const written = await this.context.db
        .update(githubPullRequest)
        .set({ version: saved.version + 1, ...columnsOf(saved) })
        .where(
          and(
            at(saved.workspaceId, saved.url),
            eq(githubPullRequest.version, saved.version),
          ),
        )
        .returning({ url: githubPullRequest.url });

      if (written.length === 0) {
        throw new PullRequestVersionConflictError(saved.url.value);
      }

      await this.events.dispatch(saved.pullEvents());
    });
  }

  async remove(removed: PullRequest): Promise<void> {
    await this.context.inTransaction(async () => {
      const gone = await this.context.db
        .delete(githubPullRequest)
        .where(
          and(
            at(removed.workspaceId, removed.url),
            eq(githubPullRequest.version, removed.version),
          ),
        )
        .returning({ url: githubPullRequest.url });

      if (gone.length === 0) {
        throw new PullRequestVersionConflictError(removed.url.value);
      }

      await this.events.dispatch(removed.pullEvents());
    });
  }
}
