import { ReviewComment } from '@change-review/domain/aggregates/review-comment.aggregate';
import {
  Review,
  type ReviewVerdict,
} from '@change-review/domain/aggregates/review.aggregate';
import { AuthorName } from '@change-review/domain/value-objects/author-name.vo';
import { commitSha } from '@change-review/domain/value-objects/commit-sha.fake-spec';
import type { CommitSha } from '@change-review/domain/value-objects/commit-sha.vo';
import { ReviewAnchor } from '@change-review/domain/value-objects/review-anchor.vo';
import { ReviewAuthor } from '@change-review/domain/value-objects/review-author.vo';
import { ReviewCommentId } from '@change-review/domain/value-objects/review-comment-id.vo';
import { ReviewId } from '@change-review/domain/value-objects/review-id.vo';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { GitHubReviewsInMemory } from './github-reviews-in-memory';
import {
  ReviewDeliveriesInMemory,
  TASK,
  WORKSPACE,
} from './review-deliveries-in-memory';

const B = commitSha('b');
const C = commitSha('c');

const ADA = ReviewAuthor.person(UserId.of('user_ada'), AuthorName.of('Ada'));
const NOW = new Date('2026-12-26T09:00:00.000Z');

const submission = (
  verdict: ReviewVerdict,
  reviewedCommit: CommitSha | null,
  drafts: readonly ReviewComment[] = [],
) =>
  Review.submit({
    id: ReviewId.of('review_1'),
    workspaceId: WORKSPACE,
    taskId: TASK,
    repository: null,
    author: ADA,
    verdict,
    body: 'Good.',
    reviewedCommit,
    drafts,
    now: NOW,
  });

const reviewOf = (
  verdict: ReviewVerdict,
  reviewedCommit: CommitSha | null = B,
) => submission(verdict, reviewedCommit).review;

const APPROVES_B =
  '**Approves commit `bbbbbbb`.** The pull request is now at `ccccccc`, which this review doesn’t cover, so Spotlight posted it as a comment and not as an approval.\n\nGood.';

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('A review covers its commit', () => {
  it('does not approve a commit that was pushed after the person approved an earlier one', async () => {
    const github = new GitHubReviewsInMemory(B.value);
    const spotlight = new ReviewDeliveriesInMemory();

    spotlight.submitted(reviewOf('approve'));
    github.push(C.value);
    await spotlight.deliverDue();

    expect(github.reviews).toEqual([
      {
        event: 'COMMENT',
        commit: B.value,
        body: APPROVES_B,
        onLines: 0,
        head: C.value,
      },
    ]);
  });

  const postedAfter = async (
    review: Review,
    happens: (
      github: GitHubReviewsInMemory,
      spotlight: ReviewDeliveriesInMemory,
    ) => void | Promise<void>,
    own = false,
  ) => {
    const github = new GitHubReviewsInMemory(B.value, own);
    const spotlight = new ReviewDeliveriesInMemory();

    spotlight.submitted(review);
    await happens(github, spotlight);
    await spotlight.deliverDue();

    return {
      posted: github.reviews.map(({ event, commit, body }) => ({
        event,
        commit: commit.slice(0, 1),
        body,
      })),
      review: spotlight.reviews.get('review_1'),
    };
  };

  it('approves the commit the person saw while the pull request is at it', async () => {
    const { posted } = await postedAfter(reviewOf('approve'), () => {});

    expect(posted).toEqual([{ event: 'APPROVE', commit: 'b', body: 'Good.' }]);
  });

  it('covers its own commit however long the review waits for the pull request', async () => {
    const { posted } = await postedAfter(
      reviewOf('approve'),
      async (github, spotlight) => {
        spotlight.withoutPullRequest();
        await spotlight.deliverDue();
        github.push(C.value);
        spotlight.opensPullRequest();
      },
    );

    expect(posted).toEqual([
      { event: 'COMMENT', commit: 'b', body: APPROVES_B },
    ]);
  });

  it('looks at the head again when it tries again after a push', async () => {
    const { posted } = await postedAfter(
      reviewOf('approve'),
      async (github, spotlight) => {
        github.answersWith('unavailable');
        await spotlight.deliverDue();
        github.answersWith(null);
        github.push(C.value);
      },
    );

    expect(posted).toEqual([
      { event: 'COMMENT', commit: 'b', body: APPROVES_B },
    ]);
  });

  it('comments on the head, naming the commit it covers, where a force push removed that commit', async () => {
    const { posted, review } = await postedAfter(
      reviewOf('approve'),
      (github) => github.forcePush(C.value),
    );

    expect(posted).toEqual([
      { event: 'COMMENT', commit: 'c', body: APPROVES_B },
    ]);
    expect(review?.postedAsComment).toBe(true);
  });

  it('looks at the head once more where a force push took the commit away just before the posting', async () => {
    const { posted, review } = await postedAfter(
      reviewOf('approve'),
      (github) => github.forcePushBeforeTheNextReview(C.value),
    );

    expect(posted).toEqual([
      { event: 'COMMENT', commit: 'c', body: APPROVES_B },
    ]);
    expect(review?.state).toBe('posted');
  });

  it.each([404, 410])(
    'posts once where GitHub took the review, answers %i to its comments, and somebody pushed',
    async (status) => {
      const github = new GitHubReviewsInMemory(B.value);
      const spotlight = new ReviewDeliveriesInMemory();
      const drafted = ReviewComment.draft({
        id: ReviewCommentId.of('comment_1'),
        workspaceId: WORKSPACE,
        taskId: TASK,
        anchor: ReviewAnchor.onLines({
          path: 'src/a.ts',
          side: 'new',
          line: 2,
        }),
        body: 'Name this.',
        author: ADA,
        now: NOW,
      });
      const { review, claimed } = submission('approve', B, [drafted]);

      for (const comment of claimed) {
        await spotlight.commentRepository.save(comment);
      }
      spotlight.submitted(review);
      github.refusesToListComments(status, C.value);
      await spotlight.deliverDue();
      await spotlight.deliverDue();

      expect(github.reviews).toMatchObject([
        { event: 'APPROVE', commit: B.value, onLines: 1 },
      ]);
      expect(spotlight.reviews.get('review_1')?.state).toBe('posted');
    },
  );

  it('comments on the head where nobody knows which commit the approval covers', async () => {
    const { posted } = await postedAfter(reviewOf('approve', null), () => {});

    expect(posted).toEqual([
      {
        event: 'COMMENT',
        commit: 'b',
        body: '**Approves.** Spotlight doesn’t know which commit this review covers, so it posted it as a comment and not as an approval.\n\nGood.',
      },
    ]);
  });

  it('says once that it approves on the reviewer’s own pull request that moved on, and says both on a request for changes', async () => {
    const moves = (github: GitHubReviewsInMemory) => github.push(C.value);
    const approved = await postedAfter(reviewOf('approve'), moves, true);
    const requested = await postedAfter(
      reviewOf('request-changes'),
      moves,
      true,
    );

    expect(approved.posted).toEqual([
      { event: 'COMMENT', commit: 'b', body: APPROVES_B },
    ]);
    expect(requested.posted).toEqual([
      {
        event: 'COMMENT',
        commit: 'b',
        body: '**Requests changes.**\n\nThis review covers commit `bbbbbbb`. The pull request is now at `ccccccc`.\n\nGood.',
      },
    ]);
  });
});
