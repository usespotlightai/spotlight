// What Spotlight keeps of a pull request itself: its title, author, branch, size and state, as GitHub says them.
//
//   "Retry uploads" by ada, then a word without an author   // → still by ada
//   touched, saying nothing new                             // → remembered, not announced
//   closed at 4, then seen open at 4                        // → still closed
//
// Each law is one the code states already, in its comments and plain tests; none is a new decision.
// The spaces are small, so every history in them runs.
import { isDeepStrictEqual } from 'node:util';

import {
  closingOf,
  PullRequest,
  type PullRequestSnapshot,
} from '@github/domain/aggregates/pull-request.aggregate';
import { PullRequestClosed } from '@github/domain/events/pull-request-closed.event';
import { PullRequestReopened } from '@github/domain/events/pull-request-reopened.event';
import { PullRequestRevertMerged } from '@github/domain/events/pull-request-revert-merged.event';
import { PullRequestUpdated } from '@github/domain/events/pull-request-updated.event';
import { BotComment } from '@github/domain/value-objects/bot-comment.vo';
import { DraftPeriod } from '@github/domain/value-objects/draft-period.vo';
import { MergeabilityDue } from '@github/domain/value-objects/mergeability-due.vo';
import { PullRequestChecks } from '@github/domain/value-objects/pull-request-checks.vo';
import { PullRequestReview } from '@github/domain/value-objects/pull-request-review.vo';
import { PullRequestThread } from '@github/domain/value-objects/pull-request-thread.vo';
import { PullRequestUrl } from '@shared-kernel/domain/value-objects/pull-request-url.vo';
import { Repository } from '@shared-kernel/domain/value-objects/repository.vo';
import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles';

import { noting, saying, seen } from './histories';
import {
  FROM,
  NOW,
  OPENED_AT,
  PullRequestsInMemory,
  REPOSITORY,
  snapshotOf,
  syncOver,
  URL_7,
  WORKSPACE,
} from './pull-requests-in-memory';

const TESTS =
  'src/contexts/github/domain/aggregates/pull-request.aggregate.spec.ts';

const minute = (n: number): Date => new Date(OPENED_AT.getTime() + n * 60_000);
const minuteOf = (at: Date): number =>
  (at.getTime() - OPENED_AT.getTime()) / 60_000;
const minuteOrNull = (at: Date | null): number | null => at && minuteOf(at);

const COMMIT = 'c'.repeat(40);
const REVERTED_BY = 'https://github.com/acme/api/pull/9';

const everythingOf = (known: PullRequest) => ({
  url: known.url.value,
  repository: known.repository.value,
  number: known.number,
  title: known.title,
  author: known.author,
  authorIsBot: known.authorIsBot,
  branch: known.branch,
  size: known.size && { ...known.size },
  openedAt: minuteOf(known.openedAt),
  draft: known.draft,
  readyForReviewAt: minuteOrNull(known.readyForReviewAt),
  draftPeriods: known.draftPeriods.map(({ from }) => minuteOf(from)),
  state: known.state,
  closedAt: minuteOrNull(known.closedAt),
  updatedAt: minuteOf(known.updatedAt),
  stateAt: minuteOrNull(known.stateAt),
  reverts: known.reverts && { ...known.reverts },
  revertReason: known.revertReason,
  reviews: known.reviews.map(({ id }) => id),
  dismissedReviews: [...known.dismissedReviews],
  comments: [...known.comments],
  deletedComments: [...known.deletedComments],
  botComments: known.botComments.map(({ id }) => id),
  threads: known.threads.map(({ id }) => id),
  revertedBy: known.revertedBy && known.revertedBy.value,
  revertedBecause: known.revertedBecause,
  mergeable: known.mergeable,
  base: known.base,
  mergeabilityDue: known.mergeabilityDue && minuteOf(known.mergeabilityDue.at),
  head: known.headChecks && known.headChecks.head,
  isStored: known.isStored,
});

type Everything = ReturnType<typeof everythingOf>;

// What a pull request has when GitHub said the least it can of it.
const LEAST: Everything = {
  url: URL_7,
  repository: 'acme/api',
  number: 7,
  title: 'Retry uploads',
  author: null,
  authorIsBot: false,
  branch: null,
  size: null,
  openedAt: 0,
  draft: false,
  readyForReviewAt: null,
  draftPeriods: [],
  state: 'open',
  closedAt: null,
  updatedAt: 0,
  stateAt: null,
  reverts: null,
  revertReason: null,
  reviews: [],
  dismissedReviews: [],
  comments: [],
  deletedComments: [],
  botComments: [],
  threads: [],
  revertedBy: null,
  revertedBecause: null,
  mergeable: null,
  base: null,
  mergeabilityDue: null,
  head: null,
  isStored: true,
};

// ---- 1. What is stored is read back ----

type Stored = Parameters<typeof PullRequest.rehydrate>[0];

const STORED_LEAST: Stored = {
  workspaceId: WORKSPACE,
  url: PullRequestUrl.of(URL_7),
  repository: REPOSITORY,
  number: 7,
  version: 1,
  title: 'Retry uploads',
  author: null,
  authorIsBot: false,
  branch: null,
  size: null,
  openedAt: minute(0),
  draft: false,
  readyForReviewAt: null,
  draftPeriods: [],
  stage: { kind: 'open' },
  updatedAt: minute(0),
  stateAt: null,
  reverts: null,
  revertReason: null,
  reviews: [],
  dismissedReviews: [],
  comments: [],
  deletedComments: [],
  botComments: [],
  threads: [],
  revertedBy: null,
  revertedBecause: null,
  mergeable: null,
};

const STORED: Record<
  'the least' | 'everything',
  { readonly input: Stored; readonly read: Everything }
> = {
  'the least': { input: STORED_LEAST, read: LEAST },
  everything: {
    input: {
      ...STORED_LEAST,
      author: 'ada',
      authorIsBot: true,
      branch: 'fix',
      size: { additions: 1, deletions: 2, changedFiles: 3 },
      draft: true,
      readyForReviewAt: minute(1),
      draftPeriods: [DraftPeriod.openedAt(minute(2))],
      stage: { kind: 'closed', closedAt: minute(3) },
      updatedAt: minute(4),
      stateAt: minute(6),
      reverts: { kind: 'number', number: 5 },
      revertReason: 'It was slow.',
      reviews: [
        PullRequestReview.of({
          id: 1,
          state: 'approved',
          login: 'grace',
          byBot: false,
          at: null,
        }),
      ],
      dismissedReviews: [2],
      comments: [3],
      deletedComments: [4],
      botComments: [
        BotComment.of({
          id: 5,
          on: 'line',
          login: 'coderabbitai[bot]',
          opensThread: true,
          deleted: false,
        }),
      ],
      threads: [
        PullRequestThread.of({
          id: 'A',
          firstCommentId: 5,
          login: null,
          byBot: true,
          resolved: true,
        }),
      ],
      revertedBy: PullRequestUrl.of(REVERTED_BY),
      revertedBecause: 'It broke the build.',
      mergeable: false,
      base: 'main',
      mergeabilityDue: MergeabilityDue.at(minute(5)),
      headChecks: PullRequestChecks.pushed('abc1234', minute(4)),
    },
    read: {
      ...LEAST,
      author: 'ada',
      authorIsBot: true,
      branch: 'fix',
      size: { additions: 1, deletions: 2, changedFiles: 3 },
      draft: true,
      readyForReviewAt: 1,
      draftPeriods: [2],
      state: 'closed',
      closedAt: 3,
      updatedAt: 4,
      stateAt: 6,
      reverts: { kind: 'number', number: 5 },
      revertReason: 'It was slow.',
      reviews: [1],
      dismissedReviews: [2],
      comments: [3],
      deletedComments: [4],
      botComments: [5],
      threads: ['A'],
      revertedBy: REVERTED_BY,
      revertedBecause: 'It broke the build.',
      mergeable: false,
      base: 'main',
      mergeabilityDue: 5,
      head: 'abc1234',
    },
  },
};

oracleProperty({
  id: 'read-back',
  law: {
    statement:
      'A stored pull request is read back with everything that was stored of it, and with nothing where nothing was.',
    authority:
      'PullRequest.rehydrate and Props in pull-request.aggregate.ts, whose optional fields are null until GitHub said them.',
    limits:
      'Not the database columns: the mapper has its own tests. Of a list, which items it holds.',
  },
  owns: [
    'src/contexts/github/domain/aggregates/pull-request.aggregate.ts#PullRequest.rehydrate',
    'src/contexts/github/domain/aggregates/pull-request.aggregate.ts#PullRequest.author',
    'src/contexts/github/domain/aggregates/pull-request.aggregate.ts#PullRequest.authorIsBot',
    'src/contexts/github/domain/aggregates/pull-request.aggregate.ts#PullRequest.branch',
    'src/contexts/github/domain/aggregates/pull-request.aggregate.ts#PullRequest.openedAt',
    'src/contexts/github/domain/aggregates/pull-request.aggregate.ts#PullRequest.draft',
    'src/contexts/github/domain/aggregates/pull-request.aggregate.ts#PullRequest.readyForReviewAt',
    'src/contexts/github/domain/aggregates/pull-request.aggregate.ts#PullRequest.reviews',
    'src/contexts/github/domain/aggregates/pull-request.aggregate.ts#PullRequest.dismissedReviews',
    'src/contexts/github/domain/aggregates/pull-request.aggregate.ts#PullRequest.deletedComments',
    'src/contexts/github/domain/aggregates/pull-request.aggregate.ts#PullRequest.botComments',
    'src/contexts/github/domain/aggregates/pull-request.aggregate.ts#PullRequest.threads',
    'src/contexts/github/domain/aggregates/pull-request.aggregate.ts#PullRequest.mergeable',
    'src/contexts/github/domain/aggregates/pull-request.aggregate.ts#PullRequest.base',
    'src/contexts/github/domain/aggregates/pull-request.aggregate.ts#PullRequest.mergeabilityDue',
  ],
  histories: ['the least', 'everything'] as const,
  label: (stored) => stored,
  model: (stored) => STORED[stored].read,
  driver: noting((stored, observe) => {
    observe('read', everythingOf(PullRequest.rehydrate(STORED[stored].input)));
  }),
  check: (_stored, observations, expected): Verdict =>
    differs('error', 'no errors', seen(observations, 'error'), null) ??
    differs('read', 'read back', seen(observations, 'read'), expected) ??
    pass,
  calibrations: [
    {
      name: 'it fails',
      law: 'no errors',
      history: { enumerated: 0 },
      corrupt: saying('error', 'TypeError'),
    },
    {
      name: 'the author is lost',
      law: 'read back',
      history: { enumerated: 1 },
      corrupt: saying('read', { ...STORED.everything.read, author: null }),
    },
  ],
});

// ---- 2. The first word of it ----

const FIRST: Record<
  'open' | 'a draft' | 'closed',
  {
    readonly says: Partial<PullRequestSnapshot>;
    readonly kept: Partial<Everything>;
  }
> = {
  open: {
    says: {},
    kept: { readyForReviewAt: 0, mergeabilityDue: minuteOf(NOW) },
  },
  'a draft': {
    says: { draft: true, markedDraftAt: minute(1), updatedAt: minute(2) },
    kept: {
      draft: true,
      draftPeriods: [1],
      updatedAt: 2,
      mergeabilityDue: minuteOf(NOW),
    },
  },
  closed: {
    says: { state: 'closed', closedAt: minute(3), updatedAt: minute(4) },
    kept: {
      readyForReviewAt: 0,
      state: 'closed',
      closedAt: 3,
      updatedAt: 4,
      // It closed at 3, whatever changed after.
      stateAt: 3,
    },
  },
};

oracleProperty({
  id: 'first-word',
  law: {
    statement:
      'A pull request first heard of has what GitHub says of it, its repository in lower case, and nothing GitHub did not say. While it is open, GitHub is asked at once whether it merges.',
    authority: `${TESTS}: 'records what it received about a pull request, whether or not a task owns it', 'keeps its repository in lower case, however GitHub spells it', 'is due to be read as soon as the pull request opens'.`,
    limits:
      'Not what is announced of it, nor one past retention: other pull request oracles say that.',
  },
  owns: [
    'src/contexts/github/domain/aggregates/pull-request.aggregate.ts#PullRequest.fromWebhook',
    'src/contexts/github/domain/aggregates/pull-request.aggregate.ts#normalOf',
  ],
  histories: ['open', 'a draft', 'closed'] as const,
  label: (first) => first,
  model: (first) => ({
    ...LEAST,
    title: 'Revert "Uploads"',
    author: 'ada',
    authorIsBot: true,
    branch: 'fix',
    size: { additions: 1, deletions: 2, changedFiles: 3 },
    reverts: { kind: 'number', number: 5 },
    revertReason: 'It was slow.',
    isStored: false,
    ...FIRST[first].kept,
  }),
  driver: noting((first, observe) => {
    const heard = PullRequest.fromWebhook(
      WORKSPACE,
      snapshotOf({
        repository: Repository.of('Acme/API'),
        title: 'Revert "Uploads"',
        body: 'Reverts acme/api#5\n\nIt was slow.',
        authorIsBot: true,
        size: { additions: 1, deletions: 2, changedFiles: 3 },
        ...FIRST[first].says,
      }),
      NOW,
    );

    observe('kept', heard && everythingOf(heard));
  }),
  check: (_first, observations, expected): Verdict =>
    differs('error', 'no errors', seen(observations, 'error'), null) ??
    differs('kept', 'what GitHub says', seen(observations, 'kept'), expected) ??
    pass,
  calibrations: [
    {
      name: 'it fails',
      law: 'no errors',
      history: { enumerated: 0 },
      corrupt: saying('error', 'TypeError'),
    },
    {
      name: 'nothing is kept',
      law: 'what GitHub says',
      history: { enumerated: 0 },
      corrupt: saying('kept', null),
    },
  ],
});

// ---- 3. The latest word of it ----

const SETTLED_AT = 4;
const SAID_AT = 5;

// What a word changes.
interface Facts {
  readonly title: string;
  readonly author: string | null;
  readonly authorIsBot: boolean;
  readonly branch: string | null;
  readonly size: PullRequestSnapshot['size'];
  readonly openedAt: number;
  readonly reverts: number | null;
  readonly revertReason: string | null;
}

const BARE: Facts = {
  title: 'Revert "Uploads"',
  author: null,
  authorIsBot: false,
  branch: null,
  size: null,
  openedAt: 0,
  reverts: 5,
  revertReason: 'It was slow.',
};

const SIZE = { additions: 1, deletions: 2, changedFiles: 3 };

const KNOWN = {
  bare: BARE,
  full: { ...BARE, author: 'ada', branch: 'fix', size: SIZE },
} as const satisfies Record<string, Facts>;

interface Word {
  readonly name: string;
  readonly says: Partial<PullRequestSnapshot>;
  readonly changes: Partial<Facts>;
  // The minute of the word: none when GitHub does not say.
  readonly at?: number | null;
}

const WORDS: readonly Word[] = [
  { name: 'nothing new', says: {}, changes: {}, at: null },
  { name: 'nothing new, later', says: {}, changes: {} },
  {
    name: 'a new title',
    says: { title: 'Revert "Retries"' },
    changes: { title: 'Revert "Retries"' },
  },
  {
    name: 'a new title, late',
    says: { title: 'Revert "Retries"' },
    changes: {},
    at: 1,
  },
  {
    name: 'no revert after all',
    says: { title: 'Retry uploads', body: null },
    changes: { title: 'Retry uploads', reverts: null, revertReason: null },
  },
  {
    name: 'another reason',
    says: { body: 'Reverts #5\n\nIt broke the build.' },
    changes: { revertReason: 'It broke the build.' },
  },
  {
    name: 'another author, a bot',
    says: { author: 'grace', authorIsBot: true },
    changes: { author: 'grace', authorIsBot: true },
  },
  { name: 'no author', says: { author: null, authorIsBot: true }, changes: {} },
  {
    name: 'another branch',
    says: { branch: 'other' },
    changes: { branch: 'other' },
  },
  {
    name: 'no branch, as for a fork',
    says: { branch: null },
    changes: { branch: null },
  },
  {
    name: 'more additions',
    says: { size: { ...SIZE, additions: 9 } },
    changes: { size: { ...SIZE, additions: 9 } },
  },
  {
    name: 'more deletions',
    says: { size: { ...SIZE, deletions: 9 } },
    changes: { size: { ...SIZE, deletions: 9 } },
  },
  {
    name: 'more files',
    says: { size: { ...SIZE, changedFiles: 9 } },
    changes: { size: { ...SIZE, changedFiles: 9 } },
  },
  { name: 'no size', says: { size: null }, changes: {} },
  {
    name: 'another opening',
    says: { openedAt: minute(-1) },
    changes: { openedAt: -1 },
  },
];

const wordOf = (name: string): Word => {
  const word = WORDS.find((each) => each.name === name);

  if (!word) {
    throw new Error(`No word ${name}`);
  }

  return word;
};

interface Latest {
  readonly known: keyof typeof KNOWN;
  readonly state: 'open' | 'closed' | 'merged';
  // Which of the words.
  readonly word: string;
}

oracleProperty({
  id: 'latest-word',
  law: {
    statement:
      'Spotlight keeps the latest word GitHub said of a pull request, and what it knew where that word leaves something out. Only a missing branch is a word of its own: the branch belongs to a fork. It announces a change once, a word that says nothing new is remembered but not announced, and a word older than the last changes nothing. No edit announces a revert as merged again.',
    authority: `${TESTS}: 'changes nothing where it receives what it already has', 'keeps the size it knows where it later receives none', 'ignores what GitHub said before what it already received, however late it arrives', 'remembers GitHub touching it without saying anything new', 'takes an edited description of a revert as its new reason', 'says nothing of a revert that has not merged'.`,
    limits:
      'A word that changes no state; draft periods have their own oracle.',
  },
  owns: [
    'src/contexts/github/domain/aggregates/pull-request.aggregate.ts#PullRequest.updateFrom',
    'src/contexts/github/domain/aggregates/pull-request.aggregate.ts#PullRequest.unchanged',
    'src/contexts/github/domain/aggregates/pull-request.aggregate.ts#sameSize',
    'src/contexts/github/application/services/pull-request-sync.service.ts#PullRequestSync.changing',
  ],
  histories: (['open', 'closed', 'merged'] as const).flatMap((state) =>
    (['full', 'bare'] as const).flatMap((known) =>
      WORDS.map(({ name }): Latest => ({ known, state, word: name })),
    ),
  ),
  label: ({ known, state, word }) => `${known}, ${state}: ${word}`,
  model: ({ known, state, word }) => {
    const { changes, at = SAID_AT } = wordOf(word);
    const before = state === 'open' ? 2 : SETTLED_AT;
    const said = at !== null && at > before;
    const changed = !isDeepStrictEqual(
      { ...KNOWN[known], ...changes },
      KNOWN[known],
    );

    return {
      ...KNOWN[known],
      ...changes,
      state,
      closedAt: state === 'open' ? null : SETTLED_AT,
      updatedAt: said ? at : before,
      updates: changed ? 1 : 0,
      writes: said ? 1 : 0,
      revertsMerged: 0,
    };
  },
  driver: noting(async ({ known, state, word }, observe) => {
    const pullRequests = new PullRequestsInMemory();
    const sync = syncOver(pullRequests, NOW);
    const { title, author, authorIsBot, branch, size } = KNOWN[known];
    const open = snapshotOf({
      title,
      body: 'Reverts #5\n\nIt was slow.',
      author,
      authorIsBot,
      branch,
      size,
      updatedAt: minute(2),
    });
    const now =
      state === 'open'
        ? open
        : {
            ...open,
            state,
            closedAt: minute(SETTLED_AT),
            updatedAt: minute(SETTLED_AT),
            mergeCommit: state === 'merged' ? COMMIT : null,
          };

    await sync.updateDetails(FROM, now);

    const { writes } = pullRequests;
    const { says, at = SAID_AT } = wordOf(word);
    pullRequests.events.length = 0;

    await sync.updateDetails(FROM, {
      ...now,
      ...says,
      updatedAt: at === null ? null : minute(at),
    });

    const row = pullRequests.at(URL_7);

    observe(
      'known',
      row && {
        title: row.title,
        author: row.author,
        authorIsBot: row.authorIsBot,
        branch: row.branch,
        size: row.size && { ...row.size },
        openedAt: minuteOf(row.openedAt),
        reverts: row.reverts?.kind === 'number' ? row.reverts.number : null,
        revertReason: row.revertReason,
        state: row.state,
        closedAt: minuteOrNull(row.closedAt),
        updatedAt: minuteOf(row.updatedAt),
        updates: pullRequests.events.filter(
          (each) => each instanceof PullRequestUpdated,
        ).length,
        writes: pullRequests.writes - writes,
        revertsMerged: pullRequests.events.filter(
          (each) => each instanceof PullRequestRevertMerged,
        ).length,
      },
    );
  }),
  check: (_history, observations, expected): Verdict =>
    differs('error', 'no errors', seen(observations, 'error'), null) ??
    differs(
      'known',
      'the latest word',
      seen(observations, 'known'),
      expected,
    ) ??
    pass,
  calibrations: [
    {
      name: 'it fails',
      law: 'no errors',
      history: { enumerated: 0 },
      corrupt: saying('error', 'TypeError'),
    },
    {
      name: 'nothing is known',
      law: 'the latest word',
      history: { enumerated: 0 },
      corrupt: saying('known', null),
    },
  ],
});

// ---- 4. The state a word shows ----

const BEFORE = ['open', 'closed', 'merged', 'reopened'] as const;

interface Shown {
  readonly before: (typeof BEFORE)[number];
  readonly shows: 'open' | 'closed' | 'merged' | 'merged, no commit';
  readonly closedAt: number | null;
  readonly at: number | null;
}

const KNOWN_AT = { open: 0, closed: 4, merged: 4, reopened: 6 } as const;

const TIMES = [null, 3, 4, 5, 6, 7] as const;

oracleProperty({
  id: 'state-a-word-shows',
  law: {
    statement:
      'A word shows a close, a merge or a reopening whose own webhook never came, and Spotlight announces it, a close as reconciled. A merged pull request stays merged, a closed one opens only on a word from after its close, and one that opened again stays open on a word of the close before. A merge without its commit changes nothing.',
    authority: `${TESTS}: 'keeps a merged pull request merged, whatever it receives after', 'stays closed when told it is open no later than it closed', 'clears when it closed once it opens again', 'announces a merge that a snapshot shows, as reconciled, when the webhook of the merge never came', 'stays open on a snapshot of a merge without its commit, as it cannot announce it'; and PullRequest.stageShownBy and reopenedSince.`,
    limits:
      'A merge without its commit has the time of the close already known.',
  },
  owns: [
    'src/contexts/github/domain/aggregates/pull-request.aggregate.ts#PullRequest.stageShownBy',
    'src/contexts/github/domain/aggregates/pull-request.aggregate.ts#PullRequest.reopenedSince',
    'src/contexts/github/domain/aggregates/pull-request.aggregate.ts#PullRequest.reopenedBy',
  ],
  histories: BEFORE.flatMap((before) =>
    TIMES.flatMap((at): Shown[] => [
      { before, shows: 'open', closedAt: null, at },
      { before, shows: 'merged, no commit', closedAt: 4, at },
      ...([null, 4, 5] as const).flatMap((closedAt) =>
        (['closed', 'merged'] as const).map((shows): Shown => ({
          before,
          shows,
          closedAt,
          at,
        })),
      ),
    ]).filter(
      // GitHub changed it when it closed, or later.
      ({ closedAt, at }) => closedAt === null || at === null || closedAt <= at,
    ),
  ),
  label: ({ before, shows, closedAt, at }) =>
    `${before}, then ${shows}${closedAt === null ? '' : ` since ${closedAt}`}, said at ${at ?? 'no time'}`,
  model: ({ before, shows, closedAt, at }) => {
    const knownAt = KNOWN_AT[before];
    const state = before === 'reopened' ? 'open' : before;
    const wasClosedAt = state === 'open' ? null : 4;
    const stays = {
      state,
      closedAt: wasClosedAt,
      updatedAt: Math.max(knownAt, at ?? 0),
      announced: [],
    };
    const late = at !== null && at < knownAt;

    if (late || state === 'merged' || shows === 'merged, no commit') {
      return stays;
    }

    if (shows === 'open') {
      return state === 'closed' && at !== null && at > 4
        ? {
            ...stays,
            state: 'open',
            closedAt: null,
            announced: [{ reopenedAt: at }],
          }
        : stays;
    }

    const over = shows === 'closed' && closedAt !== null && closedAt < knownAt;

    if (state === 'open' && over) {
      return stays;
    }

    const since = closedAt ?? wasClosedAt;

    return {
      ...stays,
      state: shows,
      closedAt: since,
      announced:
        shows === state
          ? []
          : [{ closedAt: since, merged: shows === 'merged', reconciled: true }],
    };
  },
  driver: noting(async ({ before, shows, closedAt, at }, observe) => {
    const pullRequests = new PullRequestsInMemory();
    const sync = syncOver(pullRequests, NOW);

    await sync.updateDetails(FROM, snapshotOf());

    if (before !== 'open') {
      await sync.closed(FROM, URL_7, null, {
        repository: REPOSITORY,
        gitHubId: null,
        merge: before === 'merged' ? { commit: COMMIT } : null,
        closedAt: minute(4),
      });
    }

    if (before === 'reopened') {
      await sync.reopened(FROM, URL_7, null, {
        repository: REPOSITORY,
        gitHubId: null,
        reopenedAt: minute(6),
      });
    }

    pullRequests.events.length = 0;

    await sync.updateDetails(
      FROM,
      snapshotOf({
        state: shows === 'merged, no commit' ? 'merged' : shows,
        mergeCommit: shows === 'merged' ? COMMIT : null,
        closedAt: closedAt === null ? null : minute(closedAt),
        updatedAt: at === null ? null : minute(at),
      }),
    );

    const row = pullRequests.at(URL_7);

    observe(
      'shown',
      row && {
        state: row.state,
        closedAt: minuteOrNull(row.closedAt),
        updatedAt: minuteOf(row.updatedAt),
        announced: pullRequests.events.flatMap((each): object[] => {
          if (each instanceof PullRequestClosed) {
            return [
              {
                closedAt: minuteOrNull(each.closedAt),
                merged: each.merge !== null,
                reconciled: each.reconciled,
              },
            ];
          }

          return each instanceof PullRequestReopened
            ? [{ reopenedAt: minuteOrNull(each.reopenedAt) }]
            : [];
        }),
      },
    );
  }),
  check: (_history, observations, expected): Verdict =>
    differs('error', 'no errors', seen(observations, 'error'), null) ??
    differs(
      'shown',
      'the state it shows',
      seen(observations, 'shown'),
      expected,
    ) ??
    pass,
  calibrations: [
    {
      name: 'it fails',
      law: 'no errors',
      history: { enumerated: 0 },
      corrupt: saying('error', 'TypeError'),
    },
    {
      name: 'nothing is shown',
      law: 'the state it shows',
      history: { enumerated: 0 },
      corrupt: saying('shown', null),
    },
  ],
});

// ---- 5. The close a word reports ----

oracleProperty({
  id: 'close-a-word-reports',
  law: {
    statement:
      'A snapshot reports no close while the pull request is open, its close or merge once GitHub closed it, and an unproven one for a merge without its commit.',
    authority:
      "The comment on closingOf in pull-request.aggregate.ts: 'none while open, and 'unproven' for a merge it does not name the commit of yet'.",
    limits: 'What a snapshot of an open pull request says of a merge commit.',
  },
  owns: [
    'src/contexts/github/domain/aggregates/pull-request.aggregate.ts#closingOf',
  ],
  histories: ['open', 'closed', 'merged', 'merged, no commit'] as const,
  label: (shows) => shows,
  model: (shows) =>
    shows === 'open'
      ? null
      : shows === 'merged, no commit'
        ? 'unproven'
        : {
            repository: 'acme/api',
            gitHubId: 70,
            commit: shows === 'merged' ? COMMIT : null,
            closedAt: 4,
          },
  driver: noting((shows, observe) => {
    const close = closingOf(
      snapshotOf({
        state: shows === 'merged, no commit' ? 'merged' : shows,
        mergeCommit: shows === 'merged' ? COMMIT : null,
        closedAt: shows === 'open' ? null : minute(4),
        gitHubId: 70,
      }),
    );

    observe(
      'close',
      close !== null && close !== 'unproven'
        ? {
            repository: close.repository.value,
            gitHubId: close.gitHubId,
            commit: close.merge?.commit ?? null,
            closedAt: minuteOrNull(close.closedAt),
          }
        : close,
    );
  }),
  check: (_shows, observations, expected): Verdict =>
    differs('error', 'no errors', seen(observations, 'error'), null) ??
    differs('close', 'its close', seen(observations, 'close'), expected) ??
    pass,
  calibrations: [
    {
      name: 'it fails',
      law: 'no errors',
      history: { enumerated: 0 },
      corrupt: saying('error', 'TypeError'),
    },
    {
      name: 'an open one is closed',
      law: 'its close',
      history: { enumerated: 0 },
      corrupt: saying('close', 'unproven'),
    },
  ],
});
