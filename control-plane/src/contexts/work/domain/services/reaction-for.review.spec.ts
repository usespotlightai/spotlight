import { Happening } from '@shared-kernel/domain/value-objects/happening.vo';
import { HarnessId } from '@shared-kernel/domain/value-objects/harness-id.vo';
import { LineRole } from '@shared-kernel/domain/value-objects/line-role.vo';
import { PullRequestUrl } from '@shared-kernel/domain/value-objects/pull-request-url.vo';
import { Repository } from '@shared-kernel/domain/value-objects/repository.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { Task } from '@work/domain/aggregates/task.aggregate';
import { ReactionFor } from '@work/domain/services/reaction-for';
import { Anchor } from '@work/domain/value-objects/anchor.vo';
import { Branch } from '@work/domain/value-objects/branch.vo';
import {
  deliveryLineOf,
  lineMapOf,
  repositoryOf,
  reviewLineOf,
  reviewsOf,
  stationOf,
} from '@work/domain/value-objects/line-map.fake-spec';
import type { LineMap } from '@work/domain/value-objects/line-map.vo';
import { Mark } from '@work/domain/value-objects/mark.vo';
import {
  ReviewRequest,
  type ReviewRequestParts,
} from '@work/domain/value-objects/review-request.vo';
import { TaskNoteBody } from '@work/domain/value-objects/task-note-body.vo';
import { TaskRank } from '@work/domain/value-objects/task-rank.vo';
import { TaskTitle } from '@work/domain/value-objects/task-title.vo';
import { Voice } from '@work/domain/value-objects/voice.vo';
import { describe, expect, it } from 'vitest';

const NOW = new Date('2026-09-18T12:00:00.000Z');
const PULL = PullRequestUrl.of('https://github.com/acme/api/pull/7');

let next = 0;
const fresh = () => {
  next += 1;
  return `id_${next}`;
};

const lineOf = (
  role: LineRole,
  repositories: readonly string[] = [],
  key?: string,
) =>
  (role.equals(LineRole.REVIEW) ? reviewLineOf : deliveryLineOf)({
    workspaceId: WorkspaceId.of('ws_1'),
    teamId: TeamId.of('team_1'),
    newId: fresh,
    harness: HarnessId.of('dev'),
    ...(key === undefined ? {} : { key }),
    repositories: repositories.map((each) => repositoryOf(Repository.of(each))),
    ...(role.equals(LineRole.REVIEW)
      ? { reviews: reviewsOf({ start: 'opened' }) }
      : {}),
  });

const review = lineOf(LineRole.REVIEW);
const delivery = lineOf(LineRole.DELIVERY, ['acme/api']);

const taskOn = (line: LineMap, now = NOW) =>
  Task.add({
    line,
    // oxlint-disable-next-line typescript/no-non-null-assertion -- the built-in lines have an entry
    at: line.entry!.id,
    title: TaskTitle.of('Retry uploads'),
    rank: TaskRank.of('i'),
    now,
    newId: fresh,
  });

const noted = (body: string) => ({
  line: review,
  body: TaskNoteBody.of(body),
  at: NOW,
  voice: Voice.world(),
});

const underwayOn = (line: LineMap, at = new Date(0)) =>
  taskOn(line, at).reviews(PULL, { outside: false }, line, at);

const finishedOn = (line: LineMap) => {
  const run = RunId.of('run_1');

  return underwayOn(line)
    .assignRun(run, line)
    .finishHere(run, line, noted('Reviewed.'));
};

const REQUEST = ReviewRequest.of({
  trigger: 'opened',
  label: null,
  pullRequest: PULL,
  author: 'octocat',
  outside: false,
  draft: false,
  merged: false,
  byBot: false,
  branch: Branch.of('fix-uploads'),
});

const requested = (
  over: {
    request?: Partial<ReviewRequestParts>;
    branchTask?: Task;
    pullRequestTask?: Task;
    reviews?: readonly Task[];
    lines?: readonly LineMap[];
    workspaceLines?: readonly LineMap[];
    anchor?: Anchor | null;
  } = {},
) =>
  ReactionFor.reviewRequested({
    lines: over.lines ?? [delivery, review],
    workspaceLines: over.workspaceLines ?? [delivery, review],
    opens: {
      lineRole: LineRole.REVIEW,
      station: null,
      title: 'Retry uploads',
      description: null,
      assignEmail: null,
      marks: [Mark.review(PULL)],
      review: REQUEST.with(over.request ?? {}),
    },
    request: REQUEST.with(over.request ?? {}),
    payload: {
      happening: Happening.of(
        `github.pull_request.${over.request?.trigger ?? 'opened'}`,
      ),
      summary: 'A pull request wants a review.',
      answers: false,
      state: 'raised',
    },
    requestAnchor: over.anchor ?? null,
    noteAnchor: over.anchor ?? null,
    branchTask: over.branchTask ?? null,
    pullRequestTask: over.pullRequestTask ?? null,
    reviews: over.reviews ?? [],
    at: NOW,
  });

describe('ReactionFor, with a review request', () => {
  it('opens a review on the line that reviews pull requests', () => {
    const answer = requested();

    expect(answer.kind).toBe('opens');
    expect(answer.kind === 'opens' && answer.on.line.key.value).toBe('review');
  });

  it('opens a review on the line that names the repository before one that takes any, and else on the first by key', () => {
    const naming = lineOf(LineRole.REVIEW, ['acme/api'], 'zeta');
    const first = lineOf(LineRole.REVIEW, [], 'alpha');
    const second = lineOf(LineRole.REVIEW, [], 'beta');
    const keyOf = (lines: readonly LineMap[]) => {
      const answer = requested({ lines });

      return answer.kind === 'opens' && answer.on.line.key.value;
    };

    expect(keyOf([first, naming, second])).toBe('zeta');
    expect(keyOf([naming, second, first])).toBe('zeta');
    expect(keyOf([second, first])).toBe('alpha');
    expect(keyOf([first, second])).toBe('alpha');
  });

  it('passes over a review line where no agent works', () => {
    const line = lineOf(LineRole.REVIEW, [], 'alpha');
    const { backlog, completed } = line;
    const empty = lineMapOf({
      id: line.id,
      workspaceId: line.workspaceId,
      teamId: line.teamId,
      key: line.key,
      name: line.name,
      role: line.role,
      reviews: line.reviews,
      stations: [
        stationOf({
          id: backlog.id,
          key: backlog.key,
          name: backlog.name,
          position: 0,
          kind: 'backlog',
        }),
        completed,
      ],
    });

    const answer = requested({ lines: [empty, review] });

    expect(empty.entry).toBeNull();
    expect(answer.kind === 'opens' && answer.on.line.id).toEqual(review.id);
    expect(requested({ lines: [empty] }).kind).not.toBe('opens');
  });

  it('takes a review only of a repository that a line of the workspace names', () => {
    expect(
      requested({
        workspaceLines: [review, lineOf(LineRole.DELIVERY, ['acme/web'])],
      }),
    ).toEqual({ kind: 'unconnected' });
    expect(requested({ workspaceLines: [] })).toEqual({ kind: 'unconnected' });
    expect(
      requested({
        workspaceLines: [lineOf(LineRole.DELIVERY, ['ACME/API'])],
      }).kind,
    ).toBe('opens');
  });

  it('does not let a review under way take a word about a repository the workspace no longer names', () => {
    const underway = underwayOn(review);

    expect(
      requested({ reviews: [underway], workspaceLines: [review] }),
    ).toEqual({ kind: 'unconnected' });
  });

  it('counts a pull request as Spotlight’s own by a branch under spotlight/, a task that holds its branch, or a task of Spotlight’s that opened it', () => {
    expect(
      requested({
        request: { branch: Branch.of('spotlight/search-1a2b-tidy') },
      }),
    ).toEqual({ kind: 'nothing' });
    expect(requested({ branchTask: taskOn(delivery) })).toEqual({
      kind: 'nothing',
    });
    expect(requested({ pullRequestTask: taskOn(delivery) })).toEqual({
      kind: 'nothing',
    });
  });

  it('does not count a pull request whose branch it does not know as Spotlight’s own', () => {
    expect(requested({ request: { branch: null } }).kind).toBe('opens');
  });

  it('does not count a pull request as Spotlight’s own because an earlier review of it has its mark', () => {
    expect(
      requested({
        pullRequestTask: taskOn(review).reviews(
          PULL,
          { outside: false },
          review,
          new Date(0),
        ),
      }).kind,
    ).toBe('opens');
  });

  it('lets a review under way receive the word, rather than opening another', () => {
    const underway = underwayOn(review);

    expect(requested({ reviews: [underway] })).toMatchObject({
      kind: 'reviewsAgain',
      by: underway,
      outcome: { kind: 'stays' },
    });
  });

  it('reviews again in the review that finished at its station, for a label, a mention or the pull request opening again', () => {
    const finished = finishedOn(review);

    expect(finished.finished).toBe(true);

    for (const request of [
      { trigger: 'labelled', label: 'spotlight' },
      { trigger: 'mentioned' },
      { trigger: 'opened' },
    ] as const) {
      const answer = requested({
        request,
        reviews: [finished],
        anchor: Anchor.of({ body: '@spotlight once more, please' }),
      });

      expect(answer).toMatchObject({ kind: 'reviewsAgain', by: finished });
      expect(answer.kind === 'reviewsAgain' && answer.outcome.kind).toBe(
        'stays',
      );
    }
  });

  it('tells a review that runs again what was asked of it, and moves it nowhere', () => {
    const anchor = Anchor.of({ body: '@spotlight look at the retries again' });
    const answer = requested({
      // No reaction of the line names an opened pull request.
      request: { trigger: 'opened' },
      reviews: [finishedOn(review)],
      anchor,
    });

    expect(answer.kind === 'reviewsAgain' && answer.outcome).toEqual({
      kind: 'stays',
      closed: null,
      line: review,
      body: TaskNoteBody.of('@spotlight look at the retries again'),
      anchor,
    });
  });

  it('keeps one open review of a pull request on a line, the newest, whichever review the lookup found first', () => {
    const older = finishedOn(review);
    const newer = underwayOn(review, new Date(1));
    const answer = requested({ reviews: [newer, older] });

    expect(answer).toMatchObject({ kind: 'reviewsAgain', by: newer });
    expect(requested({ reviews: [older, newer] })).toMatchObject({
      kind: 'reviewsAgain',
      by: newer,
    });
  });

  it('keeps the same one of two reviews opened at the same time, whichever the lookup found first', () => {
    const one = underwayOn(review, NOW);
    const other = underwayOn(review, NOW);
    const kept = one.id.value > other.id.value ? one : other;

    for (const reviews of [
      [one, other],
      [other, one],
    ]) {
      const answer = requested({ reviews });

      expect(answer.kind === 'reviewsAgain' && answer.by.id).toEqual(kept.id);
    }
  });

  it('opens a fresh review where the last one reached the completed station', () => {
    const done = finishedOn(review).react(
      review,
      review.completed.id,
      TaskRank.of('i'),
      noted('The pull request was merged.'),
    );

    expect(requested({ reviews: [done] }).kind).toBe('opens');
  });

  it('finds the open review by the pull request it reviews, also where a review on another line took its mark', () => {
    const open = underwayOn(review).releaseMark(Mark.review(PULL));

    const answer = requested({ reviews: [open] });

    expect(answer.kind).toBe('reviewsAgain');
    expect(answer.kind === 'reviewsAgain' && answer.by.id).toEqual(open.id);
  });

  it('takes the review mark back for a review that runs again', () => {
    const open = underwayOn(review).releaseMark(Mark.review(PULL));

    const answer = requested({ reviews: [open] });

    expect(
      answer.kind === 'reviewsAgain' &&
        answer.by.holdsMark(Mark.review(PULL))?.since,
    ).toEqual(NOW);
  });

  it('opens a review on its own line, apart from a review of the same pull request on another', () => {
    const elsewhere = underwayOn(lineOf(LineRole.REVIEW));

    expect(requested({ reviews: [elsewhere] }).kind).toBe('opens');
  });

  it('reviews no pull request that is already merged, also where a review of it waits', () => {
    expect(requested({ request: { merged: true } }).kind).toBe('merged');
    expect(
      requested({ request: { merged: true }, reviews: [finishedOn(review)] })
        .kind,
    ).toBe('merged');
  });

  it('replies on a merged pull request to a mention and to a label a person added', () => {
    expect(
      requested({
        request: { merged: true, trigger: 'mentioned' },
        anchor: Anchor.of({ body: '@spotlight please review' }),
      }),
    ).toEqual({ kind: 'merged', replies: true });
    expect(
      requested({
        request: { merged: true, trigger: 'labelled', label: 'spotlight' },
      }),
    ).toEqual({ kind: 'merged', replies: true });
  });

  it('replies to no label a bot added to a merged pull request', () => {
    expect(
      requested({
        request: {
          merged: true,
          trigger: 'labelled',
          label: 'spotlight',
          byBot: true,
        },
      }),
    ).toEqual({ kind: 'merged', replies: false });
  });

  it('says nothing on a merged pull request that no line would review', () => {
    expect(
      requested({
        request: {
          merged: true,
          trigger: 'mentioned',
          branch: Branch.of('spotlight/search-1a2b-tidy'),
        },
        anchor: Anchor.of({ body: '@spotlight please review' }),
      }),
    ).toEqual({ kind: 'nothing' });
    expect(
      requested({
        request: { merged: true, trigger: 'mentioned' },
        anchor: Anchor.of({ body: '@octocat please review' }),
      }),
    ).toEqual({ kind: 'nothing' });
  });
});
