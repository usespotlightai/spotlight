import { ReviewReactions } from '@change-review/application/events/handlers/review-reactions.handler';
import type { ReviewDeliveriesPort } from '@change-review/application/ports/review-deliveries.port';
import { ReviewComment } from '@change-review/domain/aggregates/review-comment.aggregate';
import { IncludedCommentPosted } from '@change-review/domain/events/included-comment-posted.event';
import { IncludedCommentReturned } from '@change-review/domain/events/included-comment-returned.event';
import { ReviewCommentDeleted } from '@change-review/domain/events/review-comment-deleted.event';
import { ReviewCommentEdited } from '@change-review/domain/events/review-comment-edited.event';
import { ReviewCommentKnownOnGitHub } from '@change-review/domain/events/review-comment-known-on-github.event';
import { ReviewCommentReplied } from '@change-review/domain/events/review-comment-replied.event';
import { ReviewSubmitted } from '@change-review/domain/events/review-submitted.event';
import type { ReviewCommentRepository } from '@change-review/domain/repositories/review-comment.repository';
import { AuthorName } from '@change-review/domain/value-objects/author-name.vo';
import { ReviewAnchor } from '@change-review/domain/value-objects/review-anchor.vo';
import { ReviewAuthor } from '@change-review/domain/value-objects/review-author.vo';
import { ReviewCommentId } from '@change-review/domain/value-objects/review-comment-id.vo';
import { ReviewId } from '@change-review/domain/value-objects/review-id.vo';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { describe, expect, it, vi } from 'vitest';

const NOW = new Date('2026-09-17T09:00:00.000Z');
const REVIEW = ReviewId.of('review_1');
const TASK = TaskId.of('task_1');
const WORKSPACE = WorkspaceId.of('ws_1');
const ADA = UserId.of('user_ada');
const COMMENT = ReviewCommentId.of('comment_1');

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

const reacting = (stored: readonly ReviewComment[] = []) => {
  const comments = new Map(stored.map((each) => [each.id.value, each]));
  const enqueue = vi.fn(async () => {});
  const repository = partial<ReviewCommentRepository>({
    find: async (id: ReviewCommentId) => comments.get(id.value) ?? null,
    save: async (comment: ReviewComment) =>
      void comments.set(comment.id.value, comment),
    ofTask: async () => [...comments.values()],
    onGitHub: async (_: WorkspaceId, githubId: number) =>
      [...comments.values()].find((each) => each.github?.id === githubId) ??
      null,
  });
  const reactions = new ReviewReactions(
    repository,
    partial<ReviewDeliveriesPort>({ enqueue }),
    { generate: () => 'sync_1' },
    { now: () => NOW, sleep: async () => {} },
  );

  return { reactions, comments, enqueue, repository };
};

describe('ReviewReactions', () => {
  it('queues a submitted review for GitHub', async () => {
    const { reactions, enqueue } = reacting();

    await reactions.onSubmitted(
      new ReviewSubmitted(REVIEW, WORKSPACE, TASK, [COMMENT]),
    );

    expect(enqueue).toHaveBeenCalledWith(
      expect.objectContaining({
        kind: 'review',
        subject: ReviewId.of('review_1'),
      }),
      NOW,
    );
  });

  it('stores where GitHub put each comment its review contains', async () => {
    const submitted = draft('comment_1').submittedIn(REVIEW);
    const elsewhere = draft('comment_2').submittedIn(ReviewId.of('review_2'));
    const { reactions, comments } = reacting([submitted, elsewhere]);

    await reactions.onCommentPosted(
      new IncludedCommentPosted(REVIEW, submitted.id, {
        id: 101,
        url: 'https://github.com/c/101',
      }),
    );
    await reactions.onCommentPosted(
      new IncludedCommentPosted(REVIEW, elsewhere.id, {
        id: 102,
        url: 'https://github.com/c/102',
      }),
    );

    expect(comments.get('comment_1')?.github?.id).toBe(101);
    expect(comments.get('comment_2')?.github).toBeNull();
  });

  it('hands back the comments of a review that was never posted to GitHub', async () => {
    const submitted = draft('comment_1').submittedIn(REVIEW);
    const deleted = draft('comment_2').submittedIn(REVIEW).deleted(ADA);
    const elsewhere = draft('comment_3').submittedIn(ReviewId.of('review_2'));
    const { reactions, comments } = reacting([submitted, deleted, elsewhere]);

    for (const each of [submitted, deleted, elsewhere]) {
      await reactions.onCommentReturned(
        new IncludedCommentReturned(REVIEW, each.id),
      );
    }

    expect(comments.get('comment_1')?.state).toBe('draft');
    expect(comments.get('comment_2')?.sending).toBe(false);
    expect(comments.get('comment_3')?.state).toBe('sending');
  });

  it('leaves a comment that is gone', async () => {
    const { reactions, comments, enqueue } = reacting();

    await reactions.onCommentPosted(
      new IncludedCommentPosted(REVIEW, COMMENT, null),
    );
    await reactions.onCommentReturned(
      new IncludedCommentReturned(REVIEW, COMMENT),
    );
    await reactions.onKnownOnGitHub(
      new ReviewCommentKnownOnGitHub(COMMENT, WORKSPACE, TASK),
    );

    expect(comments.size).toBe(0);
    expect(enqueue).not.toHaveBeenCalled();
  });

  it('has an edit to send to GitHub that was made while the review was on its way', async () => {
    const sending = draft('comment_1')
      .submittedIn(REVIEW)
      .edited('Clearer', ADA, NOW);
    sending.pullEvents();
    const { reactions, comments } = reacting([sending]);

    await reactions.onCommentPosted(
      new IncludedCommentPosted(REVIEW, sending.id, {
        id: 101,
        url: 'https://github.com/c/101',
      }),
    );

    expect(comments.get('comment_1')?.pullEvents()).toEqual([
      expect.objectContaining({ kind: 'review-comment.known-on-github' }),
      expect.objectContaining({
        kind: 'review-comment.edited',
        onGitHub: true,
      }),
    ]);
  });

  it('queues a reply, and an edit or deletion of what is already on GitHub', async () => {
    const { reactions, enqueue } = reacting();

    await reactions.onReplied(
      new ReviewCommentReplied(COMMENT, WORKSPACE, TASK),
    );
    await reactions.onEdited(
      new ReviewCommentEdited(COMMENT, WORKSPACE, TASK, true),
    );
    await reactions.onDeleted(
      new ReviewCommentDeleted(COMMENT, WORKSPACE, TASK, true),
    );

    expect(
      enqueue.mock.calls.map(
        (call) => partial<[{ kind: string }]>(call)[0].kind,
      ),
    ).toEqual(['reply', 'edit', 'delete']);
  });

  it('queues nothing for a draft edited or deleted before it was posted to GitHub', async () => {
    const { reactions, enqueue } = reacting();

    await reactions.onEdited(
      new ReviewCommentEdited(COMMENT, WORKSPACE, TASK, false),
    );
    await reactions.onDeleted(
      new ReviewCommentDeleted(COMMENT, WORKSPACE, TASK, false),
    );

    expect(enqueue).not.toHaveBeenCalled();
  });

  describe('once a comment is known on GitHub', () => {
    const received = (id: number, answersOnGitHub: number | null) =>
      ReviewComment.receive({
        id: ReviewCommentId.of(`comment_${id}`),
        workspaceId: WORKSPACE,
        taskId: TASK,
        anchor: ReviewAnchor.onLines({
          path: 'src/a.ts',
          side: 'new',
          line: 3,
        }),
        body: 'From GitHub',
        author: ReviewAuthor.onGitHub('octocat'),
        inReplyTo: null,
        answersOnGitHub,
        github: { id, url: `https://github.com/c/${id}` },
        at: NOW,
      });
    const parent = received(300, null);
    const early = received(301, 300);
    const reply = early.replied({
      id: ReviewCommentId.of('comment_reply'),
      body: 'Good point',
      author: ReviewAuthor.person(ADA, AuthorName.of('Ada')),
      now: NOW,
    });
    const known = (comment: ReviewComment) =>
      new ReviewCommentKnownOnGitHub(comment.id, WORKSPACE, TASK);

    it.each([
      ['the comment', parent],
      ['its answer', early],
    ])(
      'threads an early answer and the replies to it, told of %s',
      async (_, told) => {
        const { reactions, comments } = reacting([early, reply, parent]);

        await reactions.onKnownOnGitHub(known(told));

        expect(comments.get('comment_301')?.replyTo?.value).toBe('comment_300');
        expect(comments.get('comment_reply')?.replyTo?.value).toBe(
          'comment_300',
        );
      },
    );

    it('finishes what a failure left, whichever save it was', async () => {
      for (const failing of [1, 2]) {
        const { reactions, comments, repository } = reacting([
          early,
          reply,
          parent,
        ]);
        const { save } = repository;
        let saves = 0;

        repository.save = async (comment) => {
          saves += 1;
          if (saves === failing) {
            throw new Error('The database could not be reached.');
          }
          await save(comment);
        };

        await expect(reactions.onKnownOnGitHub(known(parent))).rejects.toThrow(
          'The database could not be reached.',
        );
        await reactions.onKnownOnGitHub(known(parent));

        expect(comments.get('comment_301')?.replyTo?.value).toBe('comment_300');
        expect(comments.get('comment_reply')?.replyTo?.value).toBe(
          'comment_300',
        );
      }
    });
  });
});
