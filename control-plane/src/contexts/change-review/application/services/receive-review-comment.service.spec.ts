import type { ReceivedReviewComment } from '@change-review/application/contracts/received-review-comment.contract';
import { ReceiveReviewComment } from '@change-review/application/services/receive-review-comment.service';
import { ReviewComment } from '@change-review/domain/aggregates/review-comment.aggregate';
import type { ReviewCommentRepository } from '@change-review/domain/repositories/review-comment.repository';
import { AuthorName } from '@change-review/domain/value-objects/author-name.vo';
import { ReviewAnchor } from '@change-review/domain/value-objects/review-anchor.vo';
import { ReviewAuthor } from '@change-review/domain/value-objects/review-author.vo';
import { ReviewCommentId } from '@change-review/domain/value-objects/review-comment-id.vo';
import { ReviewId } from '@change-review/domain/value-objects/review-id.vo';
import { optionalItems } from '@change-review/testing/optional-items.fake-spec';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { describe, expect, it } from 'vitest';

const NOW = new Date('2026-09-16T10:00:00Z');
const WORKSPACE = WorkspaceId.of('workspace_1');
const TASK = TaskId.of('task_1');

const noticed = (
  over: Partial<ReceivedReviewComment['comment']> = {},
  action: ReceivedReviewComment['action'] = 'created',
): ReceivedReviewComment => ({
  action,
  workspaceId: WORKSPACE,
  pullRequest: 'https://github.com/acme/web/pull/7',
  comment: {
    id: 300,
    url: 'https://github.com/acme/web/pull/7#discussion_r300',
    path: 'src/a.ts',
    subject: 'line',
    side: 'new',
    line: 12,
    startLine: null,
    body: 'Why not a constant?',
    inReplyToId: null,
    login: 'octocat',
    writtenAt: new Date('2026-09-16T09:00:00Z'),
    updatedAt: new Date('2026-09-16T09:00:00Z'),
    ...over,
  },
});

const receiving = (stored: ReviewComment[] = []) => {
  const comments = new Map(stored.map((each) => [each.id.value, each]));
  let generated = 0;

  const repository = partial<ReviewCommentRepository>({
    add: async (comment: ReviewComment) =>
      void comments.set(comment.id.value, comment),
    save: async (comment: ReviewComment) =>
      void comments.set(comment.id.value, comment),
    onGitHub: async (_: WorkspaceId, githubId: number) =>
      [...comments.values()].find((each) => each.github?.id === githubId) ??
      null,
    ofTask: async () => [...comments.values()],
  });

  const service = new ReceiveReviewComment(
    {
      run: async () => null,
      commitsOfTurn: async () => null,
      teamOfRun: async () => null,
      repositoriesOfRun: async () => [],
      task: async () => null,
      taskWithPullRequest: async (workspaceId, pullRequest) => ({
        id: TASK,
        workspaceId,
        teamId: null,
        pullRequests: [pullRequest],
        openPullRequests: [pullRequest],
        reviewedPullRequest: null,
        reviewing: false,
        currentRunId: null,
        working: false,
      }),
    },
    repository,
    { inTransaction: (work) => work() },
    { generate: () => `comment_new_${++generated}` },
    { now: () => NOW, sleep: async () => {} },
  );

  return { service, comments };
};

const onGitHub = (githubId: number, body = 'Earlier') =>
  ReviewComment.receive({
    id: ReviewCommentId.of(`comment_${githubId}`),
    workspaceId: WORKSPACE,
    taskId: TASK,
    anchor: ReviewAnchor.onLines({ path: 'src/a.ts', side: 'new', line: 12 }),
    body,
    author: ReviewAuthor.onGitHub('octocat'),
    inReplyTo: null,
    github: { id: githubId, url: `https://github.com/c/${githubId}` },
    at: NOW,
  });

describe('ReceiveReviewComment', () => {
  it('stores a comment made on GitHub, on its line', async () => {
    const { service, comments } = receiving();

    await service.receive(noticed({ side: 'old' }));

    const [stored] = optionalItems([...comments.values()]);
    expect(stored?.state).toBe('posted');
    expect(stored?.anchor.lines?.side).toBe('old');
    expect(stored?.anchor.lines?.line).toBe(12);
    expect(stored?.author.equals(ReviewAuthor.onGitHub('octocat'))).toBe(true);
    expect(stored?.github?.id).toBe(300);
    expect(stored?.anchor.repository?.value).toBe('web');
  });

  it('threads a reply under the comment it answers', async () => {
    const { service, comments } = receiving([onGitHub(200)]);

    await service.receive(noticed({ inReplyToId: 200 }));

    expect(comments.get('comment_new_1')?.replyTo?.value).toBe('comment_200');
  });

  it('stores nothing twice', async () => {
    const { service, comments } = receiving([onGitHub(300)]);

    await service.receive(noticed());

    expect(comments.size).toBe(1);
  });

  it('ignores its own copy of a comment edited while Spotlight was posting it', async () => {
    const posting = ReviewComment.draft({
      id: ReviewCommentId.of('comment_mine'),
      workspaceId: WORKSPACE,
      taskId: TASK,
      anchor: ReviewAnchor.onLines({ path: 'src/a.ts', side: 'new', line: 12 }),
      body: 'Why not a constant?',
      author: ReviewAuthor.person(UserId.of('user_ada'), AuthorName.of('Ada')),
      now: NOW,
    })
      .submittedIn(ReviewId.of('review_1'))
      .edited('Why not an enum?', UserId.of('user_ada'), NOW);
    const { service, comments } = receiving([posting]);

    await service.receive(
      noticed({ body: '**Ada** via Spotlight:\n\nWhy not a constant?' }),
    );

    expect(comments.size).toBe(1);
  });

  it('ignores its own copy of a comment that Spotlight is posting', async () => {
    const posting = ReviewComment.draft({
      id: ReviewCommentId.of('comment_mine'),
      workspaceId: WORKSPACE,
      taskId: TASK,
      anchor: ReviewAnchor.onLines({ path: 'src/a.ts', side: 'new', line: 12 }),
      body: 'Why not a constant?',
      author: ReviewAuthor.person(UserId.of('user_ada'), AuthorName.of('Ada')),
      now: NOW,
    }).submittedIn(ReviewId.of('review_1'));
    const { service, comments } = receiving([posting]);

    await service.receive(
      noticed({ body: '**Ada** via Spotlight:\n\nWhy not a constant?' }),
    );

    expect(comments.size).toBe(1);
  });

  it('follows an edit and a deletion made on GitHub', async () => {
    const { service, comments } = receiving([onGitHub(300)]);

    await service.receive(noticed({ body: 'Rewritten' }, 'edited'));
    expect(comments.get('comment_300')?.body).toBe('Rewritten');

    await service.receive(noticed({}, 'deleted'));
    expect(comments.get('comment_300')?.state).toBe('deleted');
  });

  it('keeps an edit made in Spotlight when its own earlier edit is received', async () => {
    const mine = ReviewComment.draft({
      id: ReviewCommentId.of('comment_mine'),
      workspaceId: WORKSPACE,
      taskId: TASK,
      anchor: ReviewAnchor.onLines({ path: 'src/a.ts', side: 'new', line: 12 }),
      body: 'Why not a constant?',
      author: ReviewAuthor.person(UserId.of('user_ada'), AuthorName.of('Ada')),
      now: NOW,
    })
      .submittedIn(ReviewId.of('review_1'))
      .postedAs({ id: 300, url: 'https://github.com/c/300' })
      .edited('First', UserId.of('user_ada'), NOW)
      .editSent('First')
      .edited('Second', UserId.of('user_ada'), NOW);
    const { service, comments } = receiving([mine]);

    await service.receive(noticed({ body: 'First' }, 'edited'));

    expect(comments.get('comment_mine')?.body).toBe('Second');
    expect(comments.get('comment_mine')?.editPending).toBe(true);
  });

  it('stores a comment made on GitHub on the whole file', async () => {
    const { service, comments } = receiving();

    await service.receive(noticed({ subject: 'file' }));

    const [stored] = optionalItems([...comments.values()]);
    expect(stored?.anchor.wholeFile).toBe(true);
  });

  it('never takes a comment on lines GitHub no longer places for one on the whole file', async () => {
    const { service, comments } = receiving();

    await service.receive(noticed({ line: null, startLine: null }));

    expect([...comments.values()]).toEqual([]);
  });

  it('keeps a comment deleted when its creation arrives after', async () => {
    const { service, comments } = receiving();

    await service.receive(noticed({}, 'deleted'));
    await service.receive(noticed());

    expect([...comments.values()].map((each) => each.state)).toEqual([
      'deleted',
    ]);
  });

  it('keeps the latest edit, whatever order the edits arrive in', async () => {
    const { service, comments } = receiving();
    const edit = (body: string, minute: number) =>
      noticed(
        { body, updatedAt: new Date(Date.UTC(2026, 8, 16, 9, minute)) },
        'edited',
      );

    await service.receive(edit('Second', 20));
    await service.receive(edit('First', 10));
    await service.receive(noticed());

    expect([...comments.values()].map((each) => each.body)).toEqual(['Second']);
  });

  it('has a reply wait for the comment it answers while that one is unknown', async () => {
    const { service, comments } = receiving();

    await service.receive(noticed({ id: 301, inReplyToId: 300 }));

    expect(comments.get('comment_new_1')?.replyTo).toBeNull();
    expect(comments.get('comment_new_1')?.answersOnGitHub).toBe(300);
  });

  it.each(['edited', 'deleted'] as const)(
    'stores no second copy when its own comment is %s on GitHub while Spotlight is posting it',
    async (action) => {
      const posting = ReviewComment.draft({
        id: ReviewCommentId.of('comment_mine'),
        workspaceId: WORKSPACE,
        taskId: TASK,
        anchor: ReviewAnchor.onLines({
          path: 'src/a.ts',
          side: 'new',
          line: 12,
        }),
        body: 'Why not a constant?',
        author: ReviewAuthor.person(
          UserId.of('user_ada'),
          AuthorName.of('Ada'),
        ),
        now: NOW,
      }).submittedIn(ReviewId.of('review_1'));
      const { service, comments } = receiving([posting]);

      await service.receive(noticed({ body: 'Reworded on GitHub' }, action));

      expect(comments.size).toBe(1);
    },
  );

  describe('takes nobody’s comment for its own copy', () => {
    const mine = (anchor: ReviewAnchor) =>
      ReviewComment.draft({
        id: ReviewCommentId.of('comment_mine'),
        workspaceId: WORKSPACE,
        taskId: TASK,
        anchor,
        body: 'Why not a constant?',
        author: ReviewAuthor.person(
          UserId.of('user_ada'),
          AuthorName.of('Ada'),
        ),
        now: NOW,
      });

    it('where someone else writes on the line of a comment that Spotlight is posting', async () => {
      const posting = mine(
        ReviewAnchor.onLines({ path: 'src/a.ts', side: 'new', line: 12 }),
      ).submittedIn(ReviewId.of('review_1'));
      const { service, comments } = receiving([posting]);

      await service.receive(noticed({ body: 'Nice' }));

      expect(comments.get('comment_new_1')?.body).toBe('Nice');
    });

    it('where a draft that was never sent was deleted', async () => {
      const deleted = mine(
        ReviewAnchor.onLines({ path: 'src/a.ts', side: 'new', line: 12 }),
      ).deleted(UserId.of('user_ada'));
      const { service, comments } = receiving([deleted]);

      await service.receive(noticed({ body: 'Reworded' }, 'edited'));

      expect(comments.get('comment_new_1')?.body).toBe('Reworded');
    });

    it('where a review said something of the whole file, which GitHub keeps in the review', async () => {
      const included = mine(ReviewAnchor.onFile('src/a.ts'))
        .submittedIn(ReviewId.of('review_1'))
        .postedAs(null);
      const { service, comments } = receiving([included]);

      await service.receive(
        noticed({ subject: 'file', body: 'Reworded' }, 'edited'),
      );

      expect(comments.get('comment_new_1')?.body).toBe('Reworded');
    });
  });
});
