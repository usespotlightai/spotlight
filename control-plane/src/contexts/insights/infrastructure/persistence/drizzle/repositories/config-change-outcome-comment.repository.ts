import {
  type CommentPlace,
  ConfigChangeOutcomeComment,
} from '@insights/domain/aggregates/config-change-outcome-comment.aggregate';
import { ConfigChangeOutcomeVersionConflictError } from '@insights/domain/exceptions/config-change-outcome-version-conflict.error';
import type { ConfigChangeOutcomeCommentRepository } from '@insights/domain/repositories/config-change-outcome-comment.repository';
import type { DeletionScope } from '@insights/domain/value-objects/deletion-scope.vo';
import {
  configChangeOutcome,
  configChangeOutcomeComment,
} from '@insights/infrastructure/persistence/drizzle/schemas/config-change-outcome.schema';
import { Injectable } from '@nestjs/common';
import { DrizzleContext } from '@platform/persistence/drizzle/drizzle.context';
import { firstOf } from '@shared-kernel/domain/item-at';
import { PendingJob } from '@shared-kernel/domain/value-objects/pending-job.vo';
import { PullRequestUrl } from '@shared-kernel/domain/value-objects/pull-request-url.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import {
  and,
  asc,
  eq,
  isNull,
  lte,
  notExists,
  or,
  type SQL,
  sql,
} from 'drizzle-orm';

type CommentRow = typeof configChangeOutcomeComment.$inferSelect;

const toComment = (row: CommentRow): ConfigChangeOutcomeComment =>
  ConfigChangeOutcomeComment.rehydrate({
    workspaceId: WorkspaceId.of(row.workspaceId),
    pullRequest: PullRequestUrl.of(row.pullRequest),
    requests: row.requests,
    job: PendingJob.rehydrate({
      attempts: row.jobAttempts,
      nextAttemptAt: row.jobDueAt,
      waitingSince: null,
    }),
    version: row.version,
  });

const columnsOf = (stored: ConfigChangeOutcomeComment) => ({
  requests: stored.requests,
  jobAttempts: stored.job.attempts,
  jobDueAt: stored.job.nextAttemptAt,
});

const placed = (place: CommentPlace): SQL | undefined =>
  and(
    eq(configChangeOutcomeComment.workspaceId, place.workspaceId.value),
    eq(configChangeOutcomeComment.pullRequest, place.pullRequest.value),
  );

const orphanedIn = (scope: DeletionScope): SQL | undefined =>
  and(
    eq(configChangeOutcomeComment.workspaceId, scope.workspaceId.value),
    scope.kind === 'workspace'
      ? undefined
      : notExists(
          sql`(select 1 from ${configChangeOutcome} where ${and(
            eq(
              configChangeOutcome.workspaceId,
              configChangeOutcomeComment.workspaceId,
            ),
            eq(
              configChangeOutcome.pullRequest,
              configChangeOutcomeComment.pullRequest,
            ),
          )})`,
        ),
  );

const conflictOf = (place: CommentPlace): Error =>
  new ConfigChangeOutcomeVersionConflictError(
    `comment on ${place.pullRequest.value}`,
  );

@Injectable()
export class DrizzleConfigChangeOutcomeCommentRepository implements ConfigChangeOutcomeCommentRepository {
  constructor(private readonly context: DrizzleContext) {}

  async find(place: CommentPlace): Promise<ConfigChangeOutcomeComment | null> {
    const row = firstOf(
      await this.context.db
        .select()
        .from(configChangeOutcomeComment)
        .where(placed(place))
        .limit(1),
    );

    return row ? toComment(row) : null;
  }

  async ofScope(
    scope: DeletionScope,
    max: number,
  ): Promise<readonly ConfigChangeOutcomeComment[]> {
    const rows = await this.context.db
      .select()
      .from(configChangeOutcomeComment)
      .where(orphanedIn(scope))
      .limit(max);

    return rows.map(toComment);
  }

  async due(now: Date, max: number): Promise<readonly CommentPlace[]> {
    const rows = await this.context.db
      .select({
        workspaceId: configChangeOutcomeComment.workspaceId,
        pullRequest: configChangeOutcomeComment.pullRequest,
      })
      .from(configChangeOutcomeComment)
      .where(
        or(
          isNull(configChangeOutcomeComment.jobDueAt),
          lte(configChangeOutcomeComment.jobDueAt, now),
        ),
      )
      .orderBy(asc(configChangeOutcomeComment.jobDueAt))
      .limit(max);

    return rows.map((row) => ({
      workspaceId: WorkspaceId.of(row.workspaceId),
      pullRequest: PullRequestUrl.of(row.pullRequest),
    }));
  }

  async add(added: ConfigChangeOutcomeComment): Promise<void> {
    const written = await this.context.db
      .insert(configChangeOutcomeComment)
      .values({
        workspaceId: added.place.workspaceId.value,
        pullRequest: added.place.pullRequest.value,
        version: added.version,
        ...columnsOf(added),
      })
      .onConflictDoNothing()
      .returning({ requests: configChangeOutcomeComment.requests });

    if (written.length === 0) {
      throw conflictOf(added.place);
    }
  }

  async save(saved: ConfigChangeOutcomeComment): Promise<void> {
    const at = and(
      placed(saved.place),
      eq(configChangeOutcomeComment.version, saved.version),
    );
    const written = saved.isDeleted
      ? await this.context.db
          .delete(configChangeOutcomeComment)
          .where(at)
          .returning({ requests: configChangeOutcomeComment.requests })
      : await this.context.db
          .update(configChangeOutcomeComment)
          .set({ version: saved.version + 1, ...columnsOf(saved) })
          .where(at)
          .returning({ requests: configChangeOutcomeComment.requests });

    if (written.length === 0) {
      throw conflictOf(saved.place);
    }
  }
}
