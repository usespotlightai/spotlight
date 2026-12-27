import type {
  ReviewedTask,
  WorkPort,
} from '@change-review/application/ports/work.port';
import { AgentReviews } from '@change-review/application/services/agent-reviews.service';
import { ReviewedCommits } from '@change-review/application/services/reviewed-commits.service';
import { SubmitReview } from '@change-review/application/services/submit-review.service';
import { ReviewComment } from '@change-review/domain/aggregates/review-comment.aggregate';
import type { Review } from '@change-review/domain/aggregates/review.aggregate';
import { InvalidReviewError } from '@change-review/domain/exceptions/invalid-review.error';
import type { ChangeStackRepository } from '@change-review/domain/repositories/change-stack.repository';
import type { ReviewCommentRepository } from '@change-review/domain/repositories/review-comment.repository';
import type { ReviewRepository } from '@change-review/domain/repositories/review.repository';
import { AuthorName } from '@change-review/domain/value-objects/author-name.vo';
import { commitSha } from '@change-review/domain/value-objects/commit-sha.fake-spec';
import { ReviewAnchor } from '@change-review/domain/value-objects/review-anchor.vo';
import { ReviewAuthor } from '@change-review/domain/value-objects/review-author.vo';
import { ReviewCommentId } from '@change-review/domain/value-objects/review-comment-id.vo';
import { nonEmpty } from '@shared-kernel/domain/non-empty';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { PullRequestUrl } from '@shared-kernel/domain/value-objects/pull-request-url.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { describe, expect, it } from 'vitest';

const NOW = new Date('2026-09-18T09:00:00.000Z');
const TASK = TaskId.of('task_1');
const WORKSPACE = WorkspaceId.of('ws_1');
const RUN = RunId.of('run_1');
const ON = { runId: RUN, taskId: TASK };

const reviewing = (
  pullRequest: string | null = 'https://github.com/acme/api/pull/7',
  reviewsIt = pullRequest !== null,
) => {
  const comments = new Map<string, ReviewComment>();
  const reviews: Review[] = [];
  let ids = 0;

  const task: ReviewedTask = {
    id: TASK,
    workspaceId: WORKSPACE,
    teamId: null,
    pullRequests: [],
    openPullRequests: [],
    reviewedPullRequest:
      nonEmpty(pullRequest) && reviewsIt
        ? PullRequestUrl.of(pullRequest)
        : null,
    reviewing: pullRequest !== null && reviewsIt,
    currentRunId: null,
    working: false,
  };

  const commentRepository = partial<ReviewCommentRepository>({
    add: async (comment: ReviewComment) =>
      void comments.set(comment.id.value, comment),
    save: async (comment: ReviewComment) =>
      void comments.set(comment.id.value, comment),
    draftsOn: async () =>
      [...comments.values()].filter((each) => each.state === 'draft'),
  });
  const work = partial<WorkPort>({
    task: async () => task,
    commitsOfTurn: async () => ({
      startedAt: NOW,
      started: [{ folder: 'api', commit: commitSha('b') }],
      ended: [{ folder: 'api', commit: commitSha('c') }],
    }),
  });
  const agent = new AgentReviews(
    work,
    commentRepository,
    new SubmitReview(
      commentRepository,
      partial<ReviewRepository>({
        add: async (review: Review) => void reviews.push(review),
      }),
      { inTransaction: (work) => work() },
      { generate: () => `id_${++ids}` },
      { now: () => NOW, sleep: async () => {} },
    ),
    new ReviewedCommits(partial<ChangeStackRepository>({}), work),
    { generate: () => `id_${++ids}` },
    { now: () => NOW, sleep: async () => {} },
  );

  return { agent, comments, reviews };
};

const LEFT = {
  path: '/src/upload.ts',
  line: 12,
  startLine: 9,
  side: 'new',
  body: 'This gives up after one try.',
};

describe('AgentReviews', () => {
  it('stores a comment the agent leaves as its draft, written by the run', async () => {
    const { agent, comments } = reviewing();

    const id = await agent.comment(ON, LEFT);
    const left = comments.get(id);

    expect(left?.state).toBe('draft');
    expect(left?.anchor).toEqual(
      ReviewAnchor.onLines({
        path: 'src/upload.ts',
        side: 'new',
        line: 12,
        startLine: 9,
      }),
    );
    expect(left?.author.userId).toBeNull();
    expect(left?.author.runId?.equals(RUN)).toBe(true);
    expect(left?.author.name.value).toBe('Spotlight');
    expect(left?.author.kind).toBe('agent');
  });

  it('submits the run’s own drafts as one review, and nobody else’s', async () => {
    const { agent, comments, reviews } = reviewing();
    const ada = ReviewComment.draft({
      id: ReviewCommentId.of('comment_ada'),
      workspaceId: WORKSPACE,
      taskId: TASK,
      anchor: ReviewAnchor.onLines({ path: 'src/a.ts', side: 'new', line: 1 }),
      body: 'Mine',
      author: ReviewAuthor.person(UserId.of('user_ada'), AuthorName.of('Ada')),
      now: NOW,
    });
    comments.set(ada.id.value, ada);

    const left = await agent.comment(ON, LEFT);
    const id = await agent.submit(ON, {
      verdict: 'request-changes',
      body: 'Uploads still give up.',
    });

    expect(reviews).toHaveLength(1);
    expect(reviews[0]?.id.value).toBe(id);
    expect(reviews[0]?.verdict).toBe('request-changes');
    expect(reviews[0]?.author.runId?.equals(RUN)).toBe(true);
    expect(reviews[0]?.author.name.value).toBe('Spotlight');
    expect(reviews[0]?.comments.map((each) => each.value)).toEqual([left]);
    expect(comments.get(left)?.state).toBe('sending');
    expect(comments.get('comment_ada')?.state).toBe('draft');
  });

  it('covers the commit the run began on, not one it came to later', async () => {
    const { agent, reviews } = reviewing();

    await agent.submit(ON, { verdict: 'approve', body: null });

    expect(reviews[0]?.reviewedCommit?.value).toBe('b'.repeat(40));
  });

  it('submits what an earlier run left unsubmitted along with its own', async () => {
    const { agent, reviews } = reviewing();

    const earlier = await agent.comment(
      { ...ON, runId: RunId.of('run_0') },
      LEFT,
    );
    const own = await agent.comment(ON, { ...LEFT, line: 20 });
    await agent.submit(ON, { verdict: 'comment', body: 'Two things.' });

    expect(reviews[0]?.comments.map((each) => each.value)).toEqual([
      earlier,
      own,
    ]);
  });

  it('rejects a comment where the task has no pull request to review', async () => {
    const { agent } = reviewing(null);

    await expect(agent.comment(ON, LEFT)).rejects.toThrow(InvalidReviewError);
    await expect(
      agent.submit(ON, { verdict: 'comment', body: 'Fine.' }),
    ).rejects.toThrow(InvalidReviewError);
  });

  it('rejects a comment on a pull request its task opened rather than reviews', async () => {
    const { agent } = reviewing('https://github.com/acme/api/pull/7', false);

    await expect(agent.comment(ON, LEFT)).rejects.toThrow(InvalidReviewError);
  });

  it('rejects a verdict it does not know, or a review that says nothing', async () => {
    const { agent } = reviewing();

    await expect(
      agent.submit(ON, { verdict: 'merge', body: 'Ship it' }),
    ).rejects.toThrow(InvalidReviewError);
    await expect(
      agent.submit(ON, { verdict: 'comment', body: '' }),
    ).rejects.toThrow(InvalidReviewError);
  });
});
