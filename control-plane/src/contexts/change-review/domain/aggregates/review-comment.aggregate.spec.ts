import {
  type GitHubAction,
  ReviewComment,
} from '@change-review/domain/aggregates/review-comment.aggregate';
import { InvalidFilePathError } from '@change-review/domain/exceptions/invalid-file-path.error';
import { InvalidReviewError } from '@change-review/domain/exceptions/invalid-review.error';
import { NotYourReviewCommentError } from '@change-review/domain/exceptions/not-your-review-comment.error';
import { commentVisibleTo } from '@change-review/domain/services/comment-visibility';
import { AuthorName } from '@change-review/domain/value-objects/author-name.vo';
import { DeliveryFailure } from '@change-review/domain/value-objects/delivery-failure.vo';
import { ReviewAnchor } from '@change-review/domain/value-objects/review-anchor.vo';
import { ReviewAuthor } from '@change-review/domain/value-objects/review-author.vo';
import { ReviewCommentId } from '@change-review/domain/value-objects/review-comment-id.vo';
import { ReviewId } from '@change-review/domain/value-objects/review-id.vo';
import { InconsistentStateError } from '@shared-kernel/domain/exceptions/inconsistent-state.error';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { describe, expect, it } from 'vitest';

const NOW = new Date('2026-09-16T10:00:00Z');
const ADA = UserId.of('user_ada');
const BOB = UserId.of('user_bob');
const UNREACHABLE = DeliveryFailure.of('github-unreachable');

const ANCHOR = ReviewAnchor.onLines({
  path: 'src/invite.ts',
  side: 'new',
  line: 12,
});

const drafted = (body = 'Should this expire?') =>
  ReviewComment.draft({
    id: ReviewCommentId.of('comment_1'),
    workspaceId: WorkspaceId.of('workspace_1'),
    taskId: TaskId.of('task_1'),
    anchor: ANCHOR,
    body,
    author: ReviewAuthor.person(ADA, AuthorName.of('Ada')),
    now: NOW,
  });

describe('ReviewAnchor', () => {
  it('rejects a line that is not a line, on a file with no path', () => {
    expect(() =>
      ReviewAnchor.onLines({ path: 'a.ts', side: 'new', line: 0 }),
    ).toThrow(InvalidReviewError);
    expect(() =>
      ReviewAnchor.onLines({ path: 'a.ts', side: 'middle', line: 3 }),
    ).toThrow(InvalidReviewError);
    expect(() =>
      ReviewAnchor.onLines({ path: ' ', side: 'old', line: 3 }),
    ).toThrow(InvalidFilePathError);
  });
});

describe('ReviewComment', () => {
  it('starts as a draft only its author sees', () => {
    const comment = drafted('  Should this expire?  ');

    expect(comment.state).toBe('draft');
    expect(comment.body).toBe('Should this expire?');
    expect(commentVisibleTo(comment, ADA)).toBe(true);
    expect(commentVisibleTo(comment, BOB)).toBe(false);
  });

  it('rejects a comment that says nothing', () => {
    expect(() => drafted('   ')).toThrow(InvalidReviewError);
  });

  it('shows to everyone once submitted, and joins GitHub once posted', () => {
    const submitted = drafted().submittedIn(ReviewId.of('review_1'));

    expect(submitted.state).toBe('sending');
    expect(submitted.reviewId?.value).toBe('review_1');
    expect(commentVisibleTo(submitted, BOB)).toBe(true);

    const posted = submitted.postedAs({
      id: 42,
      url: 'https://github.com/c/42',
    });

    expect(posted.state).toBe('posted');
    expect(posted.github?.id).toBe(42);
  });

  it('replies on the same line, to the first comment of the thread', () => {
    const posted = drafted()
      .submittedIn(ReviewId.of('review_1'))
      .postedAs({ id: 42, url: 'https://github.com/c/42' });

    const reply = posted.replied({
      id: ReviewCommentId.of('comment_2'),
      body: 'Yes, after a week',
      author: ReviewAuthor.person(BOB, AuthorName.of('Bob')),
      now: NOW,
    });

    expect(reply.state).toBe('sending');
    expect(reply.replyTo?.value).toBe('comment_1');
    expect(reply.anchor.equals(ANCHOR)).toBe(true);

    const second = reply.replied({
      id: ReviewCommentId.of('comment_3'),
      body: 'Good',
      author: ReviewAuthor.person(ADA, AuthorName.of('Ada')),
      now: NOW,
    });

    expect(second.replyTo?.value).toBe('comment_1');
  });

  it('belongs to the one review that submitted it', () => {
    const submitted = drafted().submittedIn(ReviewId.of('review_1'));

    expect(submitted.belongsTo(ReviewId.of('review_1'))).toBe(true);
    expect(submitted.belongsTo(ReviewId.of('review_2'))).toBe(false);
    expect(() => submitted.submittedIn(ReviewId.of('review_2'))).toThrow(
      InvalidReviewError,
    );
  });

  it('says what must go to GitHub when it is replied to, edited or deleted', () => {
    const posted = drafted()
      .submittedIn(ReviewId.of('review_1'))
      .postedAs({ id: 42, url: 'https://github.com/c/42' });
    posted.pullEvents();

    const reply = posted.replied({
      id: ReviewCommentId.of('comment_2'),
      body: 'Yes',
      author: ReviewAuthor.person(BOB, AuthorName.of('Bob')),
      now: NOW,
    });
    const edited = posted.edited('Better', ADA, NOW);
    const deleted = edited.deleted(ADA);

    expect(reply.pullEvents()).toEqual([
      expect.objectContaining({ kind: 'review-comment.replied' }),
    ]);
    expect(deleted.pullEvents()).toEqual([
      expect.objectContaining({
        kind: 'review-comment.edited',
        onGitHub: true,
      }),
      expect.objectContaining({
        kind: 'review-comment.deleted',
        onGitHub: true,
      }),
    ]);
    expect(drafted().deleted(ADA).pullEvents()).toEqual([
      expect.objectContaining({
        kind: 'review-comment.deleted',
        onGitHub: false,
      }),
    ]);
  });

  it('carries an edit made on its way to GitHub once it is posted', () => {
    const sending = drafted()
      .submittedIn(ReviewId.of('review_1'))
      .edited('Should this expire after a week?', ADA, NOW);

    expect(sending.pullEvents()).toEqual([
      expect.objectContaining({
        kind: 'review-comment.edited',
        onGitHub: false,
      }),
    ]);
    expect(sending.sending).toBe(true);
    expect(sending.sentBody).toBe('Should this expire?');

    const posted = sending.postedAs({ id: 42, url: 'https://github.com/c/42' });

    expect(posted.state).toBe('posted');
    expect(posted.sending).toBe(false);
    expect(posted.github?.id).toBe(42);
    expect(posted.body).toBe('Should this expire after a week?');
    expect(posted.pullEvents()).toEqual([
      expect.objectContaining({ kind: 'review-comment.known-on-github' }),
      expect.objectContaining({
        kind: 'review-comment.edited',
        onGitHub: true,
      }),
    ]);
  });

  it('stores where GitHub put a comment deleted on its way, and removes it there', () => {
    const deleted = drafted().submittedIn(ReviewId.of('review_1')).deleted(ADA);

    expect(deleted.pullEvents()).toEqual([
      expect.objectContaining({
        kind: 'review-comment.deleted',
        onGitHub: false,
      }),
    ]);

    const posted = deleted.postedAs({ id: 42, url: 'https://github.com/c/42' });

    expect(posted.state).toBe('deleted');
    expect(posted.github?.id).toBe(42);
    expect(posted.pullEvents()).toEqual([
      expect.objectContaining({ kind: 'review-comment.known-on-github' }),
      expect.objectContaining({
        kind: 'review-comment.deleted',
        onGitHub: true,
      }),
    ]);
  });

  it('has nothing to send to GitHub where a comment on its way never got there', () => {
    const deleted = drafted()
      .submittedIn(ReviewId.of('review_1'))
      .deleted(ADA)
      .postedAs(null);
    deleted.pullEvents();

    expect(deleted.sending).toBe(false);
    expect(deleted.pullEvents()).toEqual([]);
  });

  it('is posted only once', () => {
    const posted = drafted()
      .submittedIn(ReviewId.of('review_1'))
      .postedAs({ id: 42, url: 'https://github.com/c/42' });

    expect(posted.postedAs({ id: 43, url: 'https://github.com/c/43' })).toBe(
      posted,
    );
  });

  const told = (
    body: string,
    action: GitHubAction = 'created',
    answers = false,
  ) => ({ action, anchor: ANCHOR, body, answers });

  it('recognises its own posted copy even where it was edited on its way', () => {
    const edited = drafted()
      .submittedIn(ReviewId.of('review_1'))
      .edited('Something else entirely', ADA, NOW);

    expect(
      edited.isCopiedBy(told('**Ada** via Spotlight:\n\nShould this expire?')),
    ).toBe(true);
  });

  it('recognises its own posted copy when it comes back from GitHub', () => {
    const submitted = drafted().submittedIn(ReviewId.of('review_1'));

    expect(
      submitted.isCopiedBy(told(`**Ada** via Spotlight:\n\n${submitted.body}`)),
    ).toBe(true);
    expect(submitted.isCopiedBy(told('Something else'))).toBe(false);
    expect(drafted().isCopiedBy(told(drafted().body))).toBe(false);
  });

  it.each(['edited', 'deleted'] as const)(
    'recognises its own copy %s on GitHub by its place, whatever it says',
    (action) => {
      const submitted = drafted().submittedIn(ReviewId.of('review_1'));

      expect(submitted.isCopiedBy(told('Reworded', action))).toBe(true);
      expect(submitted.isCopiedBy(told('Reworded', action, true))).toBe(false);
      expect(drafted().isCopiedBy(told('Reworded', action))).toBe(false);
    },
  );

  it('rejects a reply to a draft', () => {
    expect(() =>
      drafted().replied({
        id: ReviewCommentId.of('comment_2'),
        body: 'Hm',
        author: ReviewAuthor.person(BOB, AuthorName.of('Bob')),
        now: NOW,
      }),
    ).toThrow(InvalidReviewError);
  });

  it('lets only its author edit or delete it', () => {
    const comment = drafted();

    expect(comment.edited('Better', ADA, NOW).body).toBe('Better');
    expect(() => comment.edited('Mine now', BOB, NOW)).toThrow(
      NotYourReviewCommentError,
    );
    expect(comment.deleted(ADA).state).toBe('deleted');
    expect(() => comment.deleted(BOB)).toThrow(NotYourReviewCommentError);
  });

  it('follows edits and deletions made on GitHub', () => {
    const posted = ReviewComment.receive({
      id: ReviewCommentId.of('comment_9'),
      workspaceId: WorkspaceId.of('workspace_1'),
      taskId: TaskId.of('task_1'),
      anchor: ANCHOR,
      body: 'From GitHub',
      author: ReviewAuthor.onGitHub('octocat'),
      inReplyTo: null,
      github: { id: 7, url: 'https://github.com/c/7' },
      at: NOW,
    });

    expect(commentVisibleTo(posted, ADA)).toBe(true);
    expect(posted.editedOnGitHub('Changed', NOW).body).toBe('Changed');
    expect(posted.editedAt).toBeNull();
    expect(posted.editedOnGitHub('Changed', NOW).editedAt).toEqual(NOW);
    expect(commentVisibleTo(posted.deletedOnGitHub(), ADA)).toBe(false);
  });

  it('has an edit to send to GitHub until one carrying its latest words is sent', () => {
    const posted = drafted()
      .submittedIn(ReviewId.of('review_1'))
      .postedAs({ id: 42, url: 'https://github.com/c/42' });

    expect(posted.editPending).toBe(false);

    const first = posted.edited('First', ADA, NOW);
    const second = first.edited('Second', ADA, NOW);

    expect(first.editPending).toBe(true);
    expect(second.editSent('First').editPending).toBe(true);
    expect(second.editSent('First').editSent('Second').editPending).toBe(false);
    expect(drafted().edited('Better', ADA, NOW).editPending).toBe(false);
  });

  it('never lets its own earlier edit undo a newer one', () => {
    const posted = drafted()
      .submittedIn(ReviewId.of('review_1'))
      .postedAs({ id: 42, url: 'https://github.com/c/42' });
    const later = new Date('2026-09-16T11:00:00Z');

    const sentFirst = posted
      .edited('First', ADA, NOW)
      .editSent('First')
      .edited('Second', ADA, NOW);
    const ownEdit = sentFirst.editedOnGitHub('First', later);

    expect(ownEdit.body).toBe('Second');
    expect(ownEdit.editPending).toBe(true);

    const outOfOrder = sentFirst
      .editSent('Second')
      .editedOnGitHub('Second', later)
      .editedOnGitHub('First', later);

    expect(outOfOrder.body).toBe('Second');

    const lateOwnEdit = ownEdit
      .editSent('Second')
      .editedOnGitHub('Second', later);

    expect(lateOwnEdit.body).toBe('Second');
    expect(lateOwnEdit.pendingOwnEdits.sent).toEqual([]);
    expect(lateOwnEdit.editedOnGitHub('Someone else’s', later).body).toBe(
      'Someone else’s',
    );
  });

  it('ignores an edit on GitHub older than its own edit that came back', () => {
    const at = (minute: number) => new Date(NOW.getTime() + minute * 60_000);
    const cameBack = drafted()
      .submittedIn(ReviewId.of('review_1'))
      .postedAs({ id: 42, url: 'https://github.com/c/42' })
      .edited('Mine', ADA, NOW)
      .editSent('Mine')
      .editedOnGitHub('Mine', NOW, at(2));

    expect(cameBack.editedOnGitHub('Theirs', NOW, at(1)).body).toBe('Mine');
    expect(cameBack.editedOnGitHub('Theirs', NOW, at(3)).body).toBe('Theirs');
  });

  it('says its own edit again once that comes back, where an older one on GitHub is heard after it was sent', () => {
    const at = (minute: number) => new Date(NOW.getTime() + minute * 60_000);
    const heardLate = drafted()
      .submittedIn(ReviewId.of('review_1'))
      .postedAs({ id: 42, url: 'https://github.com/c/42' })
      .edited('Mine', ADA, NOW)
      .editSent('Mine')
      .editedOnGitHub('Theirs', at(3), at(1));

    expect(heardLate.editedOnGitHub('Mine', at(4), at(2)).body).toBe('Mine');
    expect(
      heardLate.edited('Newer', ADA, at(3)).editedOnGitHub('Mine', at(4), at(2))
        .body,
    ).toBe('Newer');
    expect(
      heardLate
        .edited('Newer', ADA, at(3))
        .editSent('Newer')
        .editedOnGitHub('Mine', at(4), at(2)).body,
    ).toBe('Newer');
  });

  it('leaves an edit on GitHub of the same second as its own that comes back, as nothing tells which came last', () => {
    const sameSecond = new Date(NOW.getTime() + 60_000);
    const heard = drafted()
      .submittedIn(ReviewId.of('review_1'))
      .postedAs({ id: 42, url: 'https://github.com/c/42' })
      .edited('Mine', ADA, NOW)
      .editSent('Mine')
      .editedOnGitHub('Theirs', NOW, sameSecond)
      .editedOnGitHub('Mine', NOW, sameSecond);

    expect(heard.body).toBe('Theirs');
  });

  describe('once GitHub refused an edit for good', () => {
    const at = (minute: number) => new Date(NOW.getTime() + minute * 60_000);
    const refused = () =>
      drafted()
        .submittedIn(ReviewId.of('review_1'))
        .postedAs({ id: 42, url: 'https://github.com/c/42' })
        .editedOnGitHub('Theirs', at(1), at(1))
        .edited('Mine', ADA, at(2))
        .editSent('Mine')
        .edited('Newer', ADA, at(3))
        .editNotSent();

    it('keeps its words when the edit sent before it comes back', () => {
      expect(refused().editedOnGitHub('Mine', at(4), at(2)).body).toBe('Newer');
    });

    it('keeps its words when the first of five edits sent before it comes back', () => {
      const sixth = ['1', '2', '3', '4', '5']
        .reduce(
          (comment, body) => comment.edited(body, ADA, NOW).editSent(body),
          drafted()
            .submittedIn(ReviewId.of('review_1'))
            .postedAs({ id: 42, url: 'https://github.com/c/42' }),
        )
        .edited('6', ADA, NOW)
        .editNotSent();

      expect(sixth.editedOnGitHub('1', at(2), at(1)).body).toBe('6');
    });

    it('no longer counts as refused once someone else writes its words on GitHub', () => {
      const same = refused().editedOnGitHub('Newer', at(5), at(5));

      expect(refused().pendingOwnEdits.lastRefused).toBe(true);
      expect(same.pendingOwnEdits.lastRefused).toBe(false);
      expect(same.pendingOwnEdits.sent).toEqual(['Mine']);
    });

    it('follows what someone else writes on GitHub later, also the refused words', () => {
      const sent = refused().edited('Last', ADA, at(4)).editSent('Last');

      expect(refused().editedOnGitHub('Again', at(5), at(5)).body).toBe(
        'Again',
      );
      expect(sent.editedOnGitHub('Newer', at(6), at(6)).body).toBe('Newer');
    });

    it('says the edit sent before it again, where someone else’s edit replaced the refused words', () => {
      const replaced = drafted()
        .submittedIn(ReviewId.of('review_1'))
        .postedAs({ id: 42, url: 'https://github.com/c/42' })
        .edited('Mine', ADA, NOW)
        .editSent('Mine')
        .edited('Newer', ADA, NOW)
        .editNotSent()
        .editedOnGitHub('Theirs', at(3), at(1));

      expect(replaced.body).toBe('Theirs');
      expect(replaced.editedOnGitHub('Mine', at(4), at(2)).body).toBe('Mine');
    });
  });

  it('ignores an edit made on GitHub while its own is still pending', () => {
    const pending = drafted()
      .submittedIn(ReviewId.of('review_1'))
      .postedAs({ id: 42, url: 'https://github.com/c/42' })
      .edited('Mine', ADA, NOW);

    expect(pending.editedOnGitHub('Theirs', NOW).body).toBe('Mine');
    expect(pending.editNotSent().editedOnGitHub('Theirs', NOW).body).toBe(
      'Theirs',
    );
  });

  it('goes back to draft where the review that contains it was never posted to GitHub', () => {
    const returned = drafted()
      .submittedIn(ReviewId.of('review_1'))
      .edited('Clearer', ADA, NOW)
      .notPosted(UNREACHABLE);

    expect(returned.state).toBe('draft');
    expect(returned.reviewId).toBeNull();
    expect(returned.sending).toBe(false);
    expect(returned.body).toBe('Clearer');
    expect(returned.submittedIn(ReviewId.of('review_2')).state).toBe('sending');

    const deleted = drafted()
      .submittedIn(ReviewId.of('review_1'))
      .deleted(ADA)
      .notPosted(UNREACHABLE);

    expect(deleted.state).toBe('deleted');
    expect(deleted.sending).toBe(false);
  });

  it('rejects a reply to a comment that was never posted to GitHub', () => {
    const failed = drafted()
      .submittedIn(ReviewId.of('review_1'))
      .postedAs({ id: 42, url: 'https://github.com/c/42' })
      .replied({
        id: ReviewCommentId.of('comment_2'),
        body: 'Yes',
        author: ReviewAuthor.person(BOB, AuthorName.of('Bob')),
        now: NOW,
      })
      .notPosted(UNREACHABLE);

    expect(failed.answerable).toBe(false);
    expect(() =>
      failed.replied({
        id: ReviewCommentId.of('comment_3'),
        body: 'Still?',
        author: ReviewAuthor.person(ADA, AuthorName.of('Ada')),
        now: NOW,
      }),
    ).toThrow(InvalidReviewError);
  });

  it('is a thread on GitHub only once posted there', () => {
    const submitted = drafted().submittedIn(ReviewId.of('review_1'));
    const posted = submitted.postedAs({
      id: 42,
      url: 'https://github.com/c/42',
    });

    expect(drafted().threadOnGitHub).toBeNull();
    expect(submitted.threadOnGitHub).toBeNull();
    expect(posted.threadOnGitHub?.id).toBe(42);
    expect(posted.deleted(ADA).threadOnGitHub).toBeNull();
  });

  it('fails a reply that was never posted to GitHub', () => {
    const reply = drafted()
      .submittedIn(ReviewId.of('review_1'))
      .postedAs({ id: 42, url: 'https://github.com/c/42' })
      .replied({
        id: ReviewCommentId.of('comment_2'),
        body: 'Yes',
        author: ReviewAuthor.person(BOB, AuthorName.of('Bob')),
        now: NOW,
      })
      .notPosted(UNREACHABLE);

    expect(reply.state).toBe('failed');
    expect(reply.sending).toBe(false);
    expect(commentVisibleTo(reply, ADA)).toBe(true);
  });
});

describe('ReviewComment on GitHub', () => {
  const onGitHub = (url: string) =>
    ReviewComment.receive({
      id: ReviewCommentId.of('comment_9'),
      workspaceId: WorkspaceId.of('workspace_1'),
      taskId: TaskId.of('task_1'),
      anchor: ANCHOR,
      body: 'From GitHub',
      author: ReviewAuthor.onGitHub('octocat'),
      inReplyTo: null,
      github: { id: 7, url },
      at: NOW,
    });

  it('names the pull request it was made on', () => {
    expect(
      onGitHub('https://github.com/acme/docs/pull/3#discussion_r7')
        .pullRequestOnGitHub?.value,
    ).toBe('https://github.com/acme/docs/pull/3');
  });

  it('names no pull request where its address is not on one', () => {
    expect(onGitHub('https://github.com/c/7').pullRequestOnGitHub).toBeNull();
    expect(drafted().pullRequestOnGitHub).toBeNull();
  });

  it('cannot be answered once posted inside a review body, as it has no thread of its own', () => {
    const folded = drafted()
      .submittedIn(ReviewId.of('review_1'))
      .postedAs(null);

    expect(folded.state).toBe('posted');
    expect(folded.answerable).toBe(false);
    expect(() =>
      folded.replied({
        id: ReviewCommentId.of('comment_2'),
        body: 'Done',
        author: ReviewAuthor.person(ADA, AuthorName.of('Ada')),
        now: NOW,
      }),
    ).toThrow(InvalidReviewError);
  });

  it('drops an edit it still had to send once deleted on GitHub', () => {
    const deleted = drafted()
      .submittedIn(ReviewId.of('review_1'))
      .postedAs({ id: 42, url: 'https://github.com/c/42' })
      .edited('Clearer', ADA, NOW)
      .deletedOnGitHub();

    expect(deleted.state).toBe('deleted');
    expect(deleted.editPending).toBe(false);
    expect(deleted.deletedOnGitHub()).toBe(deleted);
  });

  it('stays in its review once deleted on GitHub, with nothing left to send or to hear of', () => {
    const deleted = drafted()
      .submittedIn(ReviewId.of('review_1'))
      .postedAs({ id: 42, url: 'https://github.com/c/42' })
      .edited('Clearer', ADA, NOW)
      .editSent('Clearer')
      .deletedOnGitHub();

    expect(deleted.reviewId?.value).toBe('review_1');
    expect(deleted.sending).toBe(false);
    expect(deleted.pendingOwnEdits.sent).toEqual([]);
    expect(deleted.editedOnGitHub('Rewritten', NOW)).toBe(deleted);
  });

  it('keeps why it failed to reach GitHub', () => {
    const reply = drafted()
      .submittedIn(ReviewId.of('review_1'))
      .postedAs({ id: 42, url: 'https://github.com/c/42' })
      .replied({
        id: ReviewCommentId.of('comment_2'),
        body: 'Done',
        author: ReviewAuthor.person(BOB, AuthorName.of('Bob')),
        now: NOW,
      })
      .notPosted(UNREACHABLE);

    expect(reply.failure).toEqual(UNREACHABLE);
    expect(reply.deleted(BOB).failure).toBeNull();
  });
});

describe('ReviewAnchor across lines', () => {
  it('stores where a comment on several lines starts', () => {
    const anchor = ReviewAnchor.onLines({
      path: 'src/a.ts',
      side: 'new',
      line: 9,
      startLine: 4,
    });

    expect(anchor.lines?.startLine).toBe(4);
  });

  it('treats a range of one line as that line', () => {
    const anchor = ReviewAnchor.onLines({
      path: 'src/a.ts',
      side: 'new',
      line: 9,
      startLine: 9,
    });

    expect(anchor.lines?.startLine).toBeNull();
  });

  it('is on the whole file, with no lines or side', () => {
    const anchor = ReviewAnchor.onFile('/src/a.ts');

    expect(anchor.path.value).toBe('src/a.ts');
    expect(anchor.wholeFile).toBe(true);
    expect(anchor.lines).toBeNull();
    expect(anchor.equals(ReviewAnchor.onFile('src/a.ts'))).toBe(true);
  });

  it('rejects a range that starts after it ends', () => {
    expect(() =>
      ReviewAnchor.onLines({
        path: 'src/a.ts',
        side: 'old',
        line: 4,
        startLine: 9,
      }),
    ).toThrow(InvalidReviewError);
  });
});

describe('ReviewComment that GitHub tells of', () => {
  const received = (
    id: number,
    over: {
      answersOnGitHub?: number;
      action?: GitHubAction;
      task?: string;
    } = {},
  ) =>
    ReviewComment.receive({
      id: ReviewCommentId.of(`comment_${id}`),
      workspaceId: WorkspaceId.of('workspace_1'),
      taskId: TaskId.of(over.task ?? 'task_1'),
      anchor: ANCHOR,
      body: 'From GitHub',
      author: ReviewAuthor.onGitHub('octocat'),
      inReplyTo: null,
      answersOnGitHub: over.answersOnGitHub ?? null,
      github: { id, url: `https://github.com/c/${id}` },
      at: new Date('2026-09-16T09:00:00Z'),
      heardBy: { action: over.action ?? 'created', at: NOW },
    });

  it('starts as what it was first heard by', () => {
    expect(received(7).editedAt).toBeNull();
    expect(received(7, { action: 'edited' }).editedAt).toEqual(NOW);
    expect(received(7, { action: 'deleted' }).state).toBe('deleted');
  });

  it('is in no review of Spotlight, and written by nobody of Spotlight', () => {
    const { github, ...rest } = received(7);

    expect(received(7).reviewId).toBeNull();
    expect(() =>
      ReviewComment.receive({
        ...rest,
        author: ReviewAuthor.person(ADA, AuthorName.of('Ada')),
        inReplyTo: null,
        github: github ?? { id: 7, url: 'https://github.com/c/7' },
        at: NOW,
      }),
    ).toThrow('comment from GitHub must have a GitHub author');
  });

  it('says what the latest edit said, also one of the same second or back to earlier words', () => {
    const at = (second: number) => new Date(NOW.getTime() + second * 1000);
    const edited = received(7).editedOnGitHub('B', NOW, at(1));

    expect(edited.editedOnGitHub('C', NOW, at(1)).body).toBe('C');
    expect(
      received(7)
        .editedOnGitHub('From GitHub', NOW, at(2))
        .editedOnGitHub('B', NOW, at(1)).body,
    ).toBe('From GitHub');
    expect(edited.editedOnGitHub('B', NOW, at(1))).toBe(edited);
    expect(edited.editedOnGitHub('C', NOW).body).toBe('C');
  });

  it('tells that it is known there, however it was first heard of', () => {
    for (const action of ['created', 'edited', 'deleted'] as const) {
      expect(received(7, { action }).pullEvents()).toEqual([
        expect.objectContaining({ kind: 'review-comment.known-on-github' }),
      ]);
    }
  });

  it('joins the thread of the comment it answers, and no other', () => {
    const answer = received(8, { answersOnGitHub: 7 });
    const threaded = answer.threadedUnder(received(7));

    expect(threaded.replyTo?.value).toBe('comment_7');
    expect(threaded.answersOnGitHub).toBeNull();

    for (const other of [
      received(9),
      received(7, { task: 'task_2' }),
      threaded,
    ]) {
      expect(() => answer.threadedUnder(other)).toThrow(InvalidReviewError);
    }
    expect(() => received(7).threadedUnder(received(9))).toThrow(
      InvalidReviewError,
    );

    const ofItself = received(7, { answersOnGitHub: 7 });

    expect(() => ofItself.threadedUnder(ofItself)).toThrow(InvalidReviewError);
  });

  it('moves with the comment it answers, and with no other', () => {
    const early = received(8, { answersOnGitHub: 7 });
    const reply = early.replied({
      id: ReviewCommentId.of('comment_2'),
      body: 'Yes',
      author: ReviewAuthor.person(BOB, AuthorName.of('Bob')),
      now: NOW,
    });

    expect(
      reply.movedWith(early.threadedUnder(received(7))).replyTo?.value,
    ).toBe('comment_7');
    expect(() => reply.movedWith(received(9))).toThrow(InvalidReviewError);
  });

  it('is refused from storage in a thread while it still waits for the comment it answers', () => {
    const { github, ...rest } = received(8);
    const stored = {
      ...rest,
      stage: {
        kind: 'posted' as const,
        reviewId: null,
        github: github && { at: github, editPending: false },
      },
    };
    const rehydrated = (
      replyTo: ReviewCommentId | null,
      answersOnGitHub: number | null,
    ) => ReviewComment.rehydrate({ ...stored, replyTo, answersOnGitHub });

    expect(rehydrated(null, 7).answersOnGitHub).toBe(7);
    expect(rehydrated(ReviewCommentId.of('comment_7'), null).state).toBe(
      'posted',
    );
    expect(() => rehydrated(ReviewCommentId.of('comment_7'), 7)).toThrow(
      InconsistentStateError,
    );
  });
});
