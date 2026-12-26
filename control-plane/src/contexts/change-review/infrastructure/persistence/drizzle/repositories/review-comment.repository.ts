import { ReviewComment } from '@change-review/domain/aggregates/review-comment.aggregate';
import { ReviewCommentVersionConflictError } from '@change-review/domain/exceptions/review-comment-version-conflict.error';
import type { ReviewCommentRepository } from '@change-review/domain/repositories/review-comment.repository';
import { AuthorName } from '@change-review/domain/value-objects/author-name.vo';
import type { FilePath } from '@change-review/domain/value-objects/file-path.vo';
import { PendingOwnEdits } from '@change-review/domain/value-objects/pending-own-edits.vo';
import { RepositoryName } from '@change-review/domain/value-objects/repository-name.vo';
import { ReviewAnchor } from '@change-review/domain/value-objects/review-anchor.vo';
import { ReviewAuthor } from '@change-review/domain/value-objects/review-author.vo';
import { ReviewCommentId } from '@change-review/domain/value-objects/review-comment-id.vo';
import { reviewCommentStageOf } from '@change-review/infrastructure/persistence/drizzle/mappers/review-comment.mapper';
import { reviewComment } from '@change-review/infrastructure/persistence/drizzle/schemas/review.schema';
import { Inject, Injectable } from '@nestjs/common';
import { DrizzleContext } from '@platform/persistence/drizzle/drizzle.context';
import {
  DOMAIN_EVENT_DISPATCHER,
  type DomainEventDispatcher,
} from '@shared-kernel/application/ports/domain-event-dispatcher.port';
import { InconsistentStateError } from '@shared-kernel/domain/exceptions/inconsistent-state.error';
import { firstOf, itemAt } from '@shared-kernel/domain/item-at';
import { nonEmpty } from '@shared-kernel/domain/non-empty';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { and, asc, eq } from 'drizzle-orm';

type Row = typeof reviewComment.$inferSelect;

const anchorOf = (row: Row): ReviewAnchor => {
  const repository = RepositoryName.optional(row.repository);

  if (row.side === null && row.line === null && row.startLine === null) {
    return ReviewAnchor.onFile(row.path, repository);
  }

  if (row.side === null || row.line === null) {
    throw new InconsistentStateError(
      'review comment',
      'is on lines without saying which side or line',
    );
  }

  return ReviewAnchor.onLines({
    repository,
    path: row.path,
    side: row.side,
    line: row.line,
    startLine: row.startLine,
  });
};

// How a refused edit is stored after those sent. No comment says it, as each is trimmed.
const REFUSED = ' ';

const storedEdits = ({ sent, lastRefused }: PendingOwnEdits): string[] =>
  lastRefused ? [...sent, REFUSED] : [...sent];

// A server of an earlier version can have sent an edit after a refused one: then it is not the last, and is over.
const pendingOwnEditsOf = (stored: readonly string[]): PendingOwnEdits =>
  PendingOwnEdits.rehydrate({
    sent: stored.filter((each) => each !== REFUSED),
    lastRefused: itemAt(stored, stored.length - 1) === REFUSED,
  });

const toComment = (row: Row): ReviewComment =>
  ReviewComment.rehydrate({
    id: ReviewCommentId.of(row.id),
    workspaceId: WorkspaceId.of(row.workspaceId),
    taskId: TaskId.of(row.taskId),
    anchor: anchorOf(row),
    body: row.body,
    author: ReviewAuthor.rehydrate({
      userId: nonEmpty(row.authorId) ? UserId.of(row.authorId) : null,
      runId: nonEmpty(row.authorRunId) ? RunId.of(row.authorRunId) : null,
      login: row.authorLogin,
      name: AuthorName.of(row.authorName),
    }),
    replyTo: nonEmpty(row.replyToId) ? ReviewCommentId.of(row.replyToId) : null,
    stage: reviewCommentStageOf(row),
    pendingOwnEdits: pendingOwnEditsOf(row.pendingOwnEdits),
    createdAt: row.createdAt,
    editedAt: row.editedAt,
    changedOnGitHubAt: row.changedOnGitHubAt,
    answersOnGitHub: row.answersOnGitHub,
    version: row.version,
  });

const toRow = (comment: ReviewComment): Row => ({
  id: comment.id.value,
  workspaceId: comment.workspaceId.value,
  taskId: comment.taskId.value,
  repository: comment.anchor.repository?.value ?? null,
  path: comment.anchor.path.value,
  side: comment.anchor.lines?.side ?? null,
  line: comment.anchor.lines?.line ?? null,
  startLine: comment.anchor.lines?.startLine ?? null,
  body: comment.body,
  authorId: comment.author.userId?.value ?? null,
  authorRunId: comment.author.runId?.value ?? null,
  authorLogin: comment.author.login,
  authorName: comment.author.name.value,
  replyToId: comment.replyTo?.value ?? null,
  reviewId: comment.reviewId?.value ?? null,
  state: comment.state,
  githubId: comment.github?.id ?? null,
  githubUrl: comment.github?.url ?? null,
  sentBody: comment.sentBody,
  editPending: comment.editPending,
  pendingOwnEdits: storedEdits(comment.pendingOwnEdits),
  createdAt: comment.createdAt,
  editedAt: comment.editedAt,
  changedOnGitHubAt: comment.changedOnGitHubAt,
  answersOnGitHub: comment.answersOnGitHub,
  failureCode: comment.failure?.code ?? null,
  failureDetail: comment.failure?.detail ?? null,
  version: comment.version,
});

@Injectable()
export class DrizzleReviewCommentRepository implements ReviewCommentRepository {
  constructor(
    private readonly context: DrizzleContext,
    @Inject(DOMAIN_EVENT_DISPATCHER)
    private readonly events: DomainEventDispatcher,
  ) {}

  async add(comment: ReviewComment): Promise<void> {
    await this.context.inTransaction(async () => {
      await this.context.db.insert(reviewComment).values(toRow(comment));
      await this.events.dispatch(comment.pullEvents());
    });
  }

  async save(comment: ReviewComment): Promise<void> {
    await this.context.inTransaction(async () => {
      await this.stored(comment);
      await this.events.dispatch(comment.pullEvents());
    });
  }

  private async stored(comment: ReviewComment): Promise<void> {
    const { id, version, ...changed } = toRow(comment);

    const written = await this.context.db
      .update(reviewComment)
      .set({ ...changed, version: version + 1 })
      .where(and(eq(reviewComment.id, id), eq(reviewComment.version, version)))
      .returning({ id: reviewComment.id });

    if (written.length === 0) {
      throw new ReviewCommentVersionConflictError(id);
    }
  }

  async find(id: ReviewCommentId): Promise<ReviewComment | null> {
    const row = firstOf(
      await this.context.db
        .select()
        .from(reviewComment)
        .where(eq(reviewComment.id, id.value))
        .limit(1),
    );

    return row ? toComment(row) : null;
  }

  async onGitHub(
    workspaceId: WorkspaceId,
    githubId: number,
  ): Promise<ReviewComment | null> {
    const row = firstOf(
      await this.context.db
        .select()
        .from(reviewComment)
        .where(
          and(
            eq(reviewComment.workspaceId, workspaceId.value),
            eq(reviewComment.githubId, githubId),
          ),
        )
        .limit(1),
    );

    return row ? toComment(row) : null;
  }

  async draftsOn(taskId: TaskId): Promise<ReviewComment[]> {
    const rows = await this.context.db
      .select()
      .from(reviewComment)
      .where(
        and(
          eq(reviewComment.taskId, taskId.value),
          eq(reviewComment.state, 'draft'),
        ),
      )
      .orderBy(asc(reviewComment.createdAt));

    return rows.map(toComment);
  }

  async ofTask(taskId: TaskId): Promise<ReviewComment[]> {
    const rows = await this.context.db
      .select()
      .from(reviewComment)
      .where(eq(reviewComment.taskId, taskId.value))
      .orderBy(asc(reviewComment.createdAt));

    return rows.map(toComment);
  }

  async onFile(taskId: TaskId, path: FilePath): Promise<ReviewComment[]> {
    const rows = await this.context.db
      .select()
      .from(reviewComment)
      .where(
        and(
          eq(reviewComment.taskId, taskId.value),
          eq(reviewComment.path, path.value),
        ),
      )
      .orderBy(asc(reviewComment.createdAt));

    return rows.map(toComment);
  }

  async remove(removed: ReviewComment): Promise<void> {
    await this.context.inTransaction(async () => {
      const deleted = await this.context.db
        .delete(reviewComment)
        .where(
          and(
            eq(reviewComment.id, removed.id.value),
            eq(reviewComment.version, removed.version),
          ),
        )
        .returning({ id: reviewComment.id });

      if (deleted.length === 0) {
        throw new ReviewCommentVersionConflictError(removed.id.value);
      }

      await this.events.dispatch(removed.pullEvents());
    });
  }
}
