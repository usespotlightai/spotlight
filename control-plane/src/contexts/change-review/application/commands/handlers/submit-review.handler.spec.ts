import { SubmitReviewHandler } from '@change-review/application/commands/handlers/submit-review.handler';
import { SubmitReviewCommand } from '@change-review/application/commands/submit-review.command';
import type {
  ReviewedTask,
  WorkPort,
} from '@change-review/application/ports/work.port';
import { ReviewedCommits } from '@change-review/application/services/reviewed-commits.service';
import { SubmitReview } from '@change-review/application/services/submit-review.service';
import type { TeamWorkAccess } from '@change-review/application/services/team-work-access.service';
import type { ChangeStack } from '@change-review/domain/aggregates/change-stack.aggregate';
import { ReviewComment } from '@change-review/domain/aggregates/review-comment.aggregate';
import type { Review } from '@change-review/domain/aggregates/review.aggregate';
import { ReviewCommentVersionConflictError } from '@change-review/domain/exceptions/review-comment-version-conflict.error';
import type { ChangeStackRepository } from '@change-review/domain/repositories/change-stack.repository';
import type { ReviewCommentRepository } from '@change-review/domain/repositories/review-comment.repository';
import type { ReviewRepository } from '@change-review/domain/repositories/review.repository';
import { AuthorName } from '@change-review/domain/value-objects/author-name.vo';
import { commitSha } from '@change-review/domain/value-objects/commit-sha.fake-spec';
import { ReviewAnchor } from '@change-review/domain/value-objects/review-anchor.vo';
import { ReviewAuthor } from '@change-review/domain/value-objects/review-author.vo';
import { ReviewCommentId } from '@change-review/domain/value-objects/review-comment-id.vo';
import { StackOrigin } from '@change-review/domain/value-objects/stack-origin.vo';
import { ApplicationError } from '@shared-kernel/application/errors/application-error';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { describe, expect, it } from 'vitest';

const NOW = new Date('2026-09-17T09:00:00.000Z');
const ADA = UserId.of('user_ada');
const TASK = TaskId.of('task_1');
const WORKSPACE = WorkspaceId.of('ws_1');

const draft = (id: string) =>
  ReviewComment.draft({
    id: ReviewCommentId.of(id),
    workspaceId: WORKSPACE,
    taskId: TASK,
    anchor: ReviewAnchor.onLines({ path: 'src/a.ts', side: 'new', line: 3 }),
    body: 'About line 3',
    author: ReviewAuthor.person(ADA, AuthorName.of('Ada')),
    now: NOW,
  });

const stackOfPush = (task: string): ChangeStack =>
  partial<ChangeStack>({
    origin: StackOrigin.push(commitSha('b'), null),
    runId: null,
    taskId: TaskId.of(task),
    repository: null,
  });

const STACKS: Readonly<Record<string, ChangeStack>> = {
  stack_mine: stackOfPush('task_1'),
  stack_other: stackOfPush('task_2'),
};

const submitting = (over: { racing?: boolean } = {}) => {
  const comments = new Map([['comment_1', draft('comment_1')]]);
  const reviews: Review[] = [];
  let ids = 0;

  const handler = new SubmitReviewHandler(
    partial<TeamWorkAccess>({
      actingInReview: async () => ({
        task: partial<ReviewedTask>({ id: TASK, workspaceId: WORKSPACE }),
        by: ADA,
        author: ReviewAuthor.person(ADA, AuthorName.of('Ada')),
      }),
    }),
    new SubmitReview(
      partial<ReviewCommentRepository>({
        draftsOn: async () =>
          [...comments.values()].filter((each) => each.state === 'draft'),
        save: async (comment: ReviewComment) => {
          if (over.racing) {
            throw new ReviewCommentVersionConflictError(comment.id.value);
          }
          comments.set(comment.id.value, comment);
        },
      }),
      partial<ReviewRepository>({
        add: async (review: Review) => void reviews.push(review),
      }),
      {
        inTransaction: async (work) => {
          const kept = reviews.length;

          try {
            return await work();
          } catch (error) {
            reviews.length = kept;
            throw error;
          }
        },
      },
      { generate: () => `review_${++ids}` },
      { now: () => NOW, sleep: async () => {} },
    ),
    new ReviewedCommits(
      partial<ChangeStackRepository>({
        find: async (id) => STACKS[id.value] ?? null,
      }),
      partial<WorkPort>({}),
    ),
  );

  return { handler, comments, reviews };
};

const command = (changeStack: string | null = null) =>
  new SubmitReviewCommand(
    'team_1',
    'run_1',
    ADA.value,
    'comment',
    '',
    null,
    changeStack,
  );

describe('SubmitReviewHandler', () => {
  it('claims the drafts for the review it submits', async () => {
    const { handler, comments, reviews } = submitting();

    await handler.execute(command());

    expect(reviews.map((each) => each.id.value)).toEqual(['review_1']);
    expect(comments.get('comment_1')?.reviewId?.value).toBe('review_1');
    expect(comments.get('comment_1')?.state).toBe('sending');
  });

  it('submits the same drafts only once, however often it is requested', async () => {
    const { handler, reviews } = submitting();

    await handler.execute(command());
    await expect(handler.execute(command())).rejects.toThrow(ApplicationError);

    expect(reviews).toHaveLength(1);
  });

  it('keeps the commit of the change that was on the page, and none for a page that did not say', async () => {
    const said = submitting();
    const older = submitting();

    await said.handler.execute(command('stack_mine'));
    await older.handler.execute(command());

    expect(said.reviews[0]?.reviewedCommit?.value).toBe('b'.repeat(40));
    expect(older.reviews[0]?.reviewedCommit).toBeNull();
  });

  it('rejects a review of a change of another task, and submits nothing', async () => {
    const { handler, reviews, comments } = submitting();

    await expect(handler.execute(command('stack_other'))).rejects.toMatchObject(
      {
        kind: 'invalid',
        message:
          'This change isn’t part of this task. Reload the page and submit again.',
      },
    );
    expect(reviews).toEqual([]);
    expect(comments.get('comment_1')?.state).toBe('draft');
  });

  it('rejects a submit that raced another for the same drafts', async () => {
    const { handler, reviews } = submitting({ racing: true });

    await expect(handler.execute(command())).rejects.toMatchObject({
      kind: 'conflict',
    });
    expect(reviews).toEqual([]);
  });
});
