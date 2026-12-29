import { ReviewComment } from '@change-review/domain/aggregates/review-comment.aggregate';
import { ReviewCommentVersionConflictError } from '@change-review/domain/exceptions/review-comment-version-conflict.error';
import { AuthorName } from '@change-review/domain/value-objects/author-name.vo';
import { DeliveryFailure } from '@change-review/domain/value-objects/delivery-failure.vo';
import { FilePath } from '@change-review/domain/value-objects/file-path.vo';
import { ReviewAnchor } from '@change-review/domain/value-objects/review-anchor.vo';
import { ReviewAuthor } from '@change-review/domain/value-objects/review-author.vo';
import { ReviewCommentId } from '@change-review/domain/value-objects/review-comment-id.vo';
import { ReviewId } from '@change-review/domain/value-objects/review-id.vo';
import { DrizzleReviewCommentRepository } from '@change-review/infrastructure/persistence/drizzle/repositories/review-comment.repository';
import { DrizzleContext } from '@platform/persistence/drizzle/drizzle.context';
import { present } from '@shared-kernel/domain/present.fake-spec';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { DrizzleQueryError, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { openDatabase, type TestDatabase } from './support/database';

const NOW = new Date('2026-09-23T10:00:00.000Z');
const TASK = TaskId.of('task_1');

let database: TestDatabase;
let comments: DrizzleReviewCommentRepository;

const drafted = (id: string, anchor: ReviewAnchor) =>
  ReviewComment.draft({
    id: ReviewCommentId.of(id),
    workspaceId: WorkspaceId.of('ws_1'),
    taskId: TASK,
    anchor,
    body: 'About this',
    author: ReviewAuthor.person(UserId.of('user_ada'), AuthorName.of('Ada')),
    now: NOW,
  });

beforeAll(async () => {
  database = await openDatabase('review_comments');
  comments = new DrizzleReviewCommentRepository(
    new DrizzleContext(database.db),
    {
      dispatch: async () => {},
    },
  );
}, 60_000);

afterAll(async () => {
  await database.close();
});

describe('storing review comments', () => {
  it('finds every comment on one file, and only on that file', async () => {
    await comments.add(drafted('on_file', ReviewAnchor.onFile('src/a.ts')));
    await comments.add(drafted('on_other', ReviewAnchor.onFile('src/b.ts')));
    await comments.add(
      drafted(
        'on_lines',
        ReviewAnchor.onLines({ path: 'src/a.ts', side: 'new', line: 3 }),
      ),
    );

    const found = await comments.onFile(TASK, FilePath.of('src/a.ts'));

    expect(found.map((each) => each.id.value).sort()).toEqual([
      'on_file',
      'on_lines',
    ]);
  });

  it('keeps why a comment failed to reach GitHub', async () => {
    const reply = drafted('to_fail', ReviewAnchor.onFile('src/d.ts'))
      .submittedIn(ReviewId.of('review_1'))
      .postedAs({ id: 301, url: 'https://github.com/o/r/pull/1#r301' })
      .replied({
        id: ReviewCommentId.of('failed_reply'),
        body: 'Done',
        author: ReviewAuthor.person(
          UserId.of('user_ada'),
          AuthorName.of('Ada'),
        ),
        now: NOW,
      });
    await comments.add(reply);
    const stored = await comments.find(reply.id);

    await comments.save(
      present(stored).notPosted(
        DeliveryFailure.of('github-rejected', 'Validation Failed'),
      ),
    );

    expect((await comments.find(reply.id))?.failure).toEqual(
      DeliveryFailure.of('github-rejected', 'Validation Failed'),
    );
  });

  it('keeps when GitHub last changed a comment, and what it answers until that is known', async () => {
    const received = (id: string, githubId: number) =>
      ReviewComment.receive({
        id: ReviewCommentId.of(id),
        workspaceId: WorkspaceId.of('ws_1'),
        taskId: TASK,
        anchor: ReviewAnchor.onFile('src/f.ts'),
        body: 'Why this?',
        author: ReviewAuthor.onGitHub('octocat'),
        inReplyTo: null,
        answersOnGitHub: githubId === 401 ? 400 : null,
        github: {
          id: githubId,
          url: `https://github.com/o/r/pull/1#r${githubId}`,
        },
        at: NOW,
        changedOnGitHubAt: NOW,
      });
    const answered = received('answered', 400);
    const early = received('early', 401);

    await comments.add(early);
    await comments.add(answered);
    const stored = present(await comments.find(early.id));

    expect(stored.changedOnGitHubAt).toEqual(NOW);
    expect(stored.answersOnGitHub).toBe(400);

    await comments.save(stored.threadedUnder(answered));
    const threaded = await comments.find(early.id);

    expect(threaded?.answersOnGitHub).toBeNull();
    expect(threaded?.replyTo?.value).toBe('answered');
  });

  it('keeps that GitHub refused the last edit, also as an earlier version stored it', async () => {
    const at = { id: 501, url: 'https://github.com/o/r/pull/1#r501' };
    const ada = UserId.of('user_ada');
    const refused = drafted('refused', ReviewAnchor.onFile('src/g.ts'))
      .submittedIn(ReviewId.of('review_1'))
      .postedAs(at)
      .edited('First', ada, NOW)
      .editSent('First')
      .edited('Second', ada, NOW)
      .editNotSent();
    const pending = async () => {
      const { sent, lastRefused } = present(
        await comments.find(refused.id),
      ).pendingOwnEdits;

      return { sent, lastRefused };
    };
    const store = (edits: readonly string[]) =>
      database.db.execute(
        sql`update review_comment set pending_own_edits = ${JSON.stringify(edits)}::jsonb where id = 'refused'`,
      );

    await comments.add(refused);
    const stored = await database.db.execute(
      sql`select pending_own_edits as edits from review_comment where id = 'refused'`,
    );

    expect(stored.rows).toEqual([{ edits: ['First', ' '] }]);
    expect(await pending()).toEqual({ sent: ['First'], lastRefused: true });

    await store(['First', ' ', 'Third']);
    expect(await pending()).toEqual({
      sent: ['First', 'Third'],
      lastRefused: false,
    });

    await store(['First']);
    expect(await pending()).toEqual({ sent: ['First'], lastRefused: false });
  });

  it('rejects a comment on a line that names no side', async () => {
    await expect(
      database.db.execute(
        sql`update review_comment set side = null where id = 'on_lines'`,
      ),
    ).rejects.toThrow(DrizzleQueryError);
  });
});

describe('removing the review comments of a task', () => {
  it('removes a comment only at the version it was read', async () => {
    const comment = drafted('versioned', ReviewAnchor.onFile('src/e.ts'));
    await comments.add(comment);
    const read = present(await comments.find(comment.id));
    await comments.save(read.edited('Changed', UserId.of('user_ada'), NOW));

    await expect(comments.remove(read)).rejects.toThrow(
      ReviewCommentVersionConflictError,
    );
  });

  it('keeps a reply on another task to one of its comments', async () => {
    const parentTask = TaskId.of('task_parent');
    const replyTask = TaskId.of('task_reply');
    const anchor = ReviewAnchor.onFile('src/c.ts');
    const parent = ReviewComment.receive({
      id: ReviewCommentId.of('parent'),
      workspaceId: WorkspaceId.of('ws_1'),
      taskId: parentTask,
      anchor,
      body: 'Why this?',
      author: ReviewAuthor.onGitHub('octocat'),
      inReplyTo: null,
      github: { id: 101, url: 'https://github.com/o/r/pull/1#r101' },
      at: NOW,
    });
    await comments.add(parent);
    await comments.add(
      ReviewComment.receive({
        id: ReviewCommentId.of('reply'),
        workspaceId: WorkspaceId.of('ws_1'),
        taskId: replyTask,
        anchor,
        body: 'Because of that.',
        author: ReviewAuthor.onGitHub('octocat'),
        inReplyTo: parent,
        github: { id: 102, url: 'https://github.com/o/r/pull/1#r102' },
        at: NOW,
      }),
    );

    for (const each of await comments.ofTask(parentTask)) {
      await comments.remove(each);
    }

    const left = await comments.ofTask(replyTask);
    expect(left.map((each) => each.replyTo?.value)).toEqual(['parent']);
  });
});
