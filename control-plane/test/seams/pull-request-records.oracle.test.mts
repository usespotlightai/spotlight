// What Spotlight keeps of pull requests over time: which were reverted, which it purges, and whether a write
// that another one overtook is tried again. And what a task keeps of the ones it owns.
//
//   merged(7), revert of 7 merges               // → 7 is reverted by 9
//   closed 181 days ago, untouched 181 days     // → purged
//   uninstalled, one cannot be purged           // → the rest are, and it fails, so it is tried again
//
// Each law is one the code states already, in its comments and plain tests; none is a new decision.
import { isDeepStrictEqual } from 'node:util';

import {
  closingOf,
  PullRequest,
} from '@github/domain/aggregates/pull-request.aggregate';
import { PullRequestClosed } from '@github/domain/events/pull-request-closed.event';
import { PullRequestPurged } from '@github/domain/events/pull-request-purged.event';
import { PullRequestRevertMerged } from '@github/domain/events/pull-request-revert-merged.event';
import { PullRequestUpdated } from '@github/domain/events/pull-request-updated.event';
import type { RevertTarget } from '@github/domain/services/revert-convention';
import { PullRequestChecks } from '@github/domain/value-objects/pull-request-checks.vo';
import { PullRequestUrl } from '@shared-kernel/domain/value-objects/pull-request-url.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles';
import { OwnedPullRequest } from '@work/domain/value-objects/owned-pull-request.vo';

import { noting, saying, seen, sequences } from './histories';
import {
  connectedTo,
  rehydratedAt,
  FROM,
  NOW,
  PullRequestsInMemory,
  QUIET,
  REPOSITORY,
  snapshotOf,
  syncOver,
  URL_7,
  WORKSPACE,
} from './pull-requests-in-memory';

const SYNC_TESTS =
  'src/contexts/github/application/services/pull-request-sync.service.spec.ts';

const DAY = 24 * 60 * 60 * 1000;
const daysAgo = (days: number): Date => new Date(NOW.getTime() - days * DAY);
const urlOf = (number: number): string =>
  `https://github.com/acme/api/pull/${number}`;

const thrownBy = async (work: () => Promise<unknown>): Promise<unknown> => {
  try {
    return await work();
  } catch (error) {
    return error instanceof Error ? error.name : String(error);
  }
};

// ---- 1. Which pull request a revert reverts ----

const TARGETS = {
  'number 7': { kind: 'number', number: 7 },
  'its title': { kind: 'title', title: 'Retry uploads' },
  'a title that ends with number 7': { kind: 'title', title: 'Retry (#7)' },
} as const satisfies Record<string, RevertTarget>;

const NAMES: readonly (keyof typeof TARGETS)[] = [
  'number 7',
  'its title',
  'a title that ends with number 7',
];

type State = 'merged' | 'open' | 'closed' | 'missing';

interface Reverting {
  readonly names: keyof typeof TARGETS;
  // Number 7, and the two pull requests with the quoted title: 5, and 6, which merged later.
  readonly seven: State;
  readonly five: State;
  readonly six: State;
  // The revert is number 9, or 7 itself.
  readonly by: 9 | 7;
}

const STATES: readonly State[] = ['merged', 'open', 'missing'];

oracleProperty({
  id: 'reverted',
  law: {
    statement:
      'When a revert merges, the merged pull request it names is marked reverted by it, with its reason, once: the one with the number it names or its quoted title ends with, and else the last merged one with the quoted title. A changed reason replaces the old one. An unmerged one is never marked, nor one that names itself.',
    authority: `${SYNC_TESTS}: 'marks the pull request a merged revert names by number reverted', 'marks the last merged pull request of a reverted title reverted', 'marks the pull request named by the squash commit a revert quotes reverted', 'falls back to the quoted title where no pull request has the number it ends with', 'does not take an unmerged pull request for the one a quoted title numbers'; and PullRequest's 'marks no open pull request reverted, nor one reverting itself'.`,
    limits: 'Not a revert that merges before Spotlight knows what it reverts.',
  },
  owns: [
    'src/contexts/github/domain/aggregates/pull-request.aggregate.ts#PullRequest.recordRevert',
    'src/contexts/github/domain/aggregates/pull-request.aggregate.ts#PullRequest.merged',
    'src/contexts/github/application/services/pull-request-sync.service.ts#PullRequestSync.revertMerged',
  ],
  histories: [
    ...NAMES.flatMap((names) =>
      STATES.flatMap((seven) =>
        STATES.flatMap((five) =>
          STATES.map((six): Reverting => ({ names, seven, five, six, by: 9 })),
        ),
      ),
    ),
    {
      names: 'number 7',
      seven: 'closed',
      five: 'missing',
      six: 'missing',
      by: 9,
    },
    {
      names: 'number 7',
      seven: 'merged',
      five: 'missing',
      six: 'missing',
      by: 7,
    },
  ],
  label: ({ names, seven, five, six, by }) =>
    `${by} names ${names}; 7 ${seven}, 5 ${five}, 6 ${six}`,
  model: ({ names, seven, five, six, by }) => {
    const numbered = names !== 'its title' && seven === 'merged' ? 7 : null;
    const titled =
      names === 'number 7'
        ? null
        : six === 'merged'
          ? 6
          : five === 'merged'
            ? 5
            : null;
    const target = numbered ?? titled;
    const marked = target !== null && target !== by;

    return {
      reverted: marked
        ? [{ number: target, by: urlOf(by), because: 'why 2' }]
        : [],
      // Once for the first reason, not again for the same one, and once for the new one.
      announced: marked ? ['why 1', 'why 2'] : [],
      writes: marked ? 2 : 0,
    };
  },
  driver: noting(async ({ names, seven, five, six, by }, observe) => {
    const pullRequests = new PullRequestsInMemory();
    const sync = syncOver(pullRequests, NOW);
    const titled = TARGETS[names];
    const quoted = titled.kind === 'title' ? titled.title : 'Retry uploads';

    for (const { number, state, title, closedAt } of [
      { number: 7, state: seven, title: 'Another title', closedAt: daysAgo(1) },
      { number: 5, state: five, title: quoted, closedAt: daysAgo(4) },
      { number: 6, state: six, title: quoted, closedAt: daysAgo(3) },
    ]) {
      if (state !== 'missing') {
        const snapshot = snapshotOf({
          number,
          title,
          state,
          closedAt: state === 'open' ? null : closedAt,
        });
        const stored = PullRequest.fromWebhook(WORKSPACE, snapshot, NOW);

        if (stored) {
          pullRequests.put(stored);
        }
      }
    }

    for (const reason of ['why 1', 'why 1', 'why 2']) {
      await sync.revertMerged(
        new PullRequestRevertMerged(
          WORKSPACE,
          PullRequestUrl.of(urlOf(by)),
          REPOSITORY,
          TARGETS[names],
          reason,
          null,
        ),
      );
    }

    observe('reverts', {
      reverted: pullRequests.all.flatMap((each) =>
        each.revertedBy
          ? [
              {
                number: each.number,
                by: each.revertedBy.value,
                because: each.revertedBecause,
              },
            ]
          : [],
      ),
      announced: pullRequests.events.flatMap((each) =>
        each instanceof PullRequestUpdated
          ? [each.updated.revertedBecause]
          : [],
      ),
      writes: pullRequests.writes,
    });
  }),
  check: (_history, observations, expected): Verdict =>
    differs('error', 'no errors', seen(observations, 'error'), null) ??
    differs('reverts', 'reverted', seen(observations, 'reverts'), expected) ??
    pass,
  calibrations: [
    {
      name: 'it fails',
      law: 'no errors',
      history: { enumerated: 0 },
      corrupt: saying('error', 'TypeError'),
    },
    {
      name: 'nothing is reverted',
      law: 'reverted',
      history: { enumerated: 0 },
      corrupt: saying('reverts', { reverted: [], announced: [] }),
    },
  ],
});

// ---- 2. A revert that merges ----

interface Merging {
  readonly reverts: boolean;
  readonly reason: string | null;
  readonly heardBy:
    | 'its close'
    | 'an edit'
    | 'its close, first'
    | 'an edit, first';
}

oracleProperty({
  id: 'revert-merges',
  law: {
    statement:
      'When a pull request that reverts another merges, that is announced once, with what it reverts, why, and when it merged, whichever webhook shows it. Nothing is announced of one that reverts nothing.',
    authority:
      "Plain tests of PullRequest, 'reverts': 'says which pull request a revert reverts once it merges', 'says why a revert reverts, as its description says, once it merges', 'says nothing of a revert that has not merged'.",
    limits:
      'How a title or description names what it reverts: revert-convention.spec.ts.',
  },
  owns: [
    'src/contexts/github/domain/aggregates/pull-request.aggregate.ts#PullRequest.recordRevertMerged',
    'src/contexts/github/domain/aggregates/pull-request.aggregate.ts#PullRequest.openedThenClosed',
    'src/contexts/github/domain/aggregates/pull-request.aggregate.ts#PullRequest.fromReconciliation',
    'src/contexts/github/domain/aggregates/pull-request.aggregate.ts#closingOf',
  ],
  histories: ([true, false] as const).flatMap((reverts) =>
    ([null, 'It broke the build.'] as const).flatMap((reason) =>
      (
        ['its close', 'an edit', 'its close, first', 'an edit, first'] as const
      ).map((heardBy): Merging => ({ reverts, reason, heardBy })),
    ),
  ),
  label: ({ reverts, reason, heardBy }) =>
    `${reverts ? 'a revert' : 'no revert'}, ${reason === null ? 'without' : 'with'} a reason, heard by ${heardBy}`,
  model: ({ reverts, reason }) => ({
    state: 'merged',
    announced: reverts
      ? [
          {
            reverts: { kind: 'number', number: 5 },
            reason,
            mergedAt: daysAgo(1).toISOString(),
          },
        ]
      : [],
  }),
  driver: noting(async ({ reverts, reason, heardBy }, observe) => {
    const pullRequests = new PullRequestsInMemory();
    const sync = syncOver(pullRequests, NOW);
    const open = snapshotOf({
      title: reverts ? 'Revert "Retry uploads"' : 'Retry uploads',
      body: [...(reverts ? ['Reverts acme/api#5'] : []), reason ?? ''].join(
        '\n\n',
      ),
    });
    const merged = {
      ...open,
      state: 'merged',
      closedAt: daysAgo(1),
      updatedAt: daysAgo(1),
      mergeCommit: 'c'.repeat(40),
    } as const;
    const close = () =>
      sync.closed(FROM, URL_7, merged, {
        repository: REPOSITORY,
        gitHubId: null,
        merge: { commit: merged.mergeCommit },
        closedAt: merged.closedAt,
      });

    if (!heardBy.endsWith('first')) {
      await sync.updateDetails(FROM, open);
    }

    if (heardBy.startsWith('its close')) {
      await close();
    }

    await sync.updateDetails(FROM, merged);
    await close();

    observe('merged', {
      state: pullRequests.at(URL_7)?.state,
      announced: pullRequests.events.flatMap((each) =>
        each instanceof PullRequestRevertMerged
          ? [
              {
                reverts: each.reverts,
                reason: each.reason,
                mergedAt: each.mergedAt?.toISOString() ?? null,
              },
            ]
          : [],
      ),
    });
  }),
  check: (_history, observations, expected): Verdict =>
    differs('error', 'no errors', seen(observations, 'error'), null) ??
    differs(
      'merged',
      'revert merged',
      seen(observations, 'merged'),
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
      name: 'the revert is not announced',
      law: 'revert merged',
      history: { enumerated: 0 },
      corrupt: saying('merged', { state: 'merged', announced: [] }),
    },
  ],
});

// ---- 3. The first that Spotlight hears of one ----

const FIRST_STATES = [
  'open',
  'closed',
  'merged',
  'merged, commit unknown',
] as const;

interface First {
  readonly by: 'an edit' | 'its close' | 'its reopening' | 'asking';
  readonly state: 'open' | 'closed' | 'merged' | 'merged, commit unknown';
  // Days since it closed, or since an open one last changed.
  readonly closed: 1 | 181;
  // Whether GitHub says who opened it, and how large it is.
  readonly sized: boolean;
}

oracleProperty({
  id: 'first-heard',
  law: {
    statement:
      'A pull request that Spotlight first hears of is stored as GitHub says it is, and announced with those details, unless it closed, or last changed while open, more than 180 days ago. Its close is announced with it, marked as reconciled unless its own webhook brought it. A merge whose commit GitHub does not name yet is stored, but not announced as a close.',
    authority:
      "PullRequest in pull-request.aggregate.ts, at fromCloseWebhook, fromReopenWebhook, fromReconciliation, firstShownBy and closingOf; and its plain tests 'records what it received about a pull request', 'takes in no pull request it first hears of by a close already past retention' and 'says which pull request a revert reverts once it merges'.",
    limits:
      'Not whether the close is announced once GitHub names the commit of a merge first stored without it.',
  },
  owns: [
    'src/contexts/github/domain/aggregates/pull-request.aggregate.ts#closingOf',
    'src/contexts/github/domain/aggregates/pull-request.aggregate.ts#PullRequest.fromWebhook',
    'src/contexts/github/domain/aggregates/pull-request.aggregate.ts#PullRequest.fromCloseWebhook',
    'src/contexts/github/domain/aggregates/pull-request.aggregate.ts#PullRequest.fromReopenWebhook',
    'src/contexts/github/domain/aggregates/pull-request.aggregate.ts#PullRequest.fromReconciliation',
    'src/contexts/github/domain/aggregates/pull-request.aggregate.ts#PullRequest.firstShownBy',
    'src/contexts/github/domain/aggregates/pull-request.aggregate.ts#PullRequest.openedThenClosed',
    'src/contexts/github/domain/aggregates/pull-request.aggregate.ts#PullRequest.recordRevertMerged',
  ],
  histories: (
    ['an edit', 'its close', 'its reopening', 'asking'] as const
  ).flatMap((by) =>
    (by === 'its reopening' ? (['open'] as const) : FIRST_STATES).flatMap(
      (state) =>
        ([1, 181] as const).flatMap((closed) =>
          [true, false].map((sized): First => ({ by, state, closed, sized })),
        ),
    ),
  ),
  label: ({ by, state, closed, sized }) =>
    `${by}: ${state} ${closed} days ago, ${sized ? 'with' : 'without'} its author and size`,
  model: ({ by, state, closed, sized }) => {
    const unknown = state === 'merged, commit unknown';
    // An open one is not taken in by a close, nor one of long ago by anything.
    const taken = closed < 180 && !(state === 'open' && by === 'its close');
    const settled = unknown ? 'merged' : state;
    const closedAt = state === 'open' ? null : daysAgo(closed).toISOString();
    // Asking and the webhook of a close say nothing of a merge that GitHub does not prove.
    const heard = taken && !(unknown && by !== 'an edit');

    return heard
      ? {
          stored: { state: settled, closedAt },
          details: {
            state: settled,
            closedAt,
            author: sized ? 'ada' : null,
            size: sized ? [1, 2, 3] : [null, null, null],
            isRevert: true,
          },
          closes:
            state === 'closed' || state === 'merged'
              ? [
                  {
                    commit: state === 'merged' ? 'c'.repeat(40) : null,
                    repository: 'acme/api',
                    gitHubId: 9,
                    closedAt,
                    reconciled: by !== 'its close',
                  },
                ]
              : [],
          reverts: settled === 'merged' ? 1 : 0,
        }
      : { stored: null, details: null, closes: [], reverts: 0 };
  },
  driver: noting(async ({ by, state, closed, sized }, observe) => {
    const pullRequests = new PullRequestsInMemory();
    const sync = syncOver(pullRequests, NOW);
    const snapshot = snapshotOf({
      title: 'Revert "Something"',
      author: sized ? 'ada' : null,
      size: sized ? { additions: 1, deletions: 2, changedFiles: 3 } : null,
      openedAt: daysAgo(200),
      state: state === 'merged, commit unknown' ? 'merged' : state,
      closedAt: state === 'open' ? null : daysAgo(closed),
      // Something else changed it since, as a comment does.
      updatedAt: daysAgo(state === 'open' ? closed : 0.5),
      gitHubId: 9,
      mergeCommit: state === 'merged' ? 'c'.repeat(40) : null,
    });
    const closing = closingOf(snapshot);

    if (by === 'an edit') {
      await sync.updateDetails(FROM, snapshot);
    } else if (by === 'its reopening') {
      await sync.reopened(FROM, URL_7, snapshot, {
        repository: REPOSITORY,
        gitHubId: 9,
        reopenedAt: snapshot.updatedAt,
      });
    } else if (closing !== 'unproven') {
      if (by === 'asking') {
        const found = PullRequest.fromReconciliation(
          WORKSPACE,
          snapshot,
          closing,
          NOW,
        );

        if (found !== null) {
          await pullRequests.add(found);
        }
      } else if (closing) {
        await sync.closed(FROM, URL_7, snapshot, closing);
      }
    }

    const row = pullRequests.at(URL_7);
    const updates = pullRequests.events.flatMap((each) =>
      each instanceof PullRequestUpdated ? [each.updated] : [],
    );
    const last = updates.pop();

    observe('first', {
      stored: row
        ? { state: row.state, closedAt: row.closedAt?.toISOString() ?? null }
        : null,
      details: last
        ? {
            state: last.state,
            closedAt: last.closedAt?.toISOString() ?? null,
            author: last.author,
            size: [last.additions, last.deletions, last.changedFiles],
            isRevert: last.isRevert,
          }
        : null,
      closes: pullRequests.events.flatMap((each) =>
        each instanceof PullRequestClosed
          ? [
              {
                commit: each.merge?.commit ?? null,
                repository: each.repository.value,
                gitHubId: each.gitHubId,
                closedAt: each.closedAt?.toISOString() ?? null,
                reconciled: each.reconciled,
              },
            ]
          : [],
      ),
      reverts: pullRequests.events.filter(
        (each) => each instanceof PullRequestRevertMerged,
      ).length,
    });
  }),
  check: (_history, observations, expected): Verdict =>
    differs('error', 'no errors', seen(observations, 'error'), null) ??
    differs('first', 'first heard', seen(observations, 'first'), expected) ??
    pass,
  calibrations: [
    {
      name: 'it fails',
      law: 'no errors',
      history: { enumerated: 0 },
      corrupt: saying('error', 'TypeError'),
    },
    {
      name: 'it is not stored',
      law: 'first heard',
      history: { enumerated: 0 },
      corrupt: saying('first', { stored: null }),
    },
  ],
});

// ---- 4. Purging ----

interface Kept {
  readonly state: 'open' | 'closed' | 'merged';
  // Days since it closed, and since GitHub last changed it.
  readonly closed: number;
  readonly touched: number;
  readonly but?:
    | 'cannot be removed'
    | 'is held'
    | 'just changed'
    | 'of another workspace';
}

interface Purge {
  readonly after: 'retention' | 'uninstalling';
  // More than a batch of ones that cannot be removed come before the others.
  readonly crowd: number;
  readonly kept: readonly Kept[];
}

const KEPT: readonly Kept[] = [
  { state: 'open', closed: 0, touched: 181 },
  { state: 'open', closed: 0, touched: 180 },
  { state: 'open', closed: 0, touched: 179 },
  { state: 'closed', closed: 181, touched: 1 },
  { state: 'closed', closed: 180, touched: 181 },
  { state: 'merged', closed: 181, touched: 181 },
  { state: 'merged', closed: 1, touched: 181 },
  { state: 'closed', closed: 181, touched: 181, but: 'cannot be removed' },
  { state: 'closed', closed: 181, touched: 181, but: 'is held' },
  { state: 'open', closed: 0, touched: 181, but: 'just changed' },
  { state: 'closed', closed: 1, touched: 1, but: 'of another workspace' },
];

const NOTHING_PURGED = { purged: [], result: 0 };

oracleProperty({
  id: 'purging',
  law: {
    statement:
      'More than 180 days after a pull request closed, or after GitHub last changed an open one, it is purged and that is announced, unless it is held or just changed. When the App is uninstalled, every pull request of its workspace is, and it fails if one is left, so it is tried again. One that cannot be removed is logged, and never keeps the rest.',
    authority: `${SYNC_TESTS}: 'purges pull requests past retention, and keeps the rest', 'keeps purging the rest where one pull request cannot be purged', 'purges past retention beyond a full batch that could not be purged', 'purges every pull request of a workspace whose GitHub App was uninstalled', "fails purging a removed installation's pull requests where one could not be purged, after purging the rest"; and PullRequest's 'retention'.`,
    limits: 'Which candidates the database finds, and how it locks them.',
  },
  owns: [
    'src/contexts/github/domain/aggregates/pull-request.aggregate.ts#PullRequest.isPastRetention',
    'src/contexts/github/domain/aggregates/pull-request.aggregate.ts#PullRequest.purge',
    'src/contexts/github/application/services/pull-request-sync.service.ts#PullRequestSync.pastRetention',
    'src/contexts/github/application/services/pull-request-sync.service.ts#PullRequestSync.uninstalled',
    'src/contexts/github/application/services/pull-request-sync.service.ts#PullRequestSync.purging',
  ],
  histories: (['retention', 'uninstalling'] as const).flatMap(
    (after): Purge[] => [
      { after, crowd: 0, kept: [] },
      ...KEPT.map((each) => ({ after, crowd: 0, kept: [each] })),
      { after, crowd: 0, kept: KEPT },
      { after, crowd: 199, kept: KEPT.slice(5, 6) },
      { after, crowd: 200, kept: KEPT.slice(5, 6) },
    ],
  ),
  label: ({ after, crowd, kept }) =>
    `${after}, ${crowd} before: ${kept.map((each) => `${each.state} closed ${each.closed} touched ${each.touched} ${each.but ?? ''}`).join('; ') || 'none'}`,
  model: ({ after, crowd, kept }) => {
    const purged = kept.flatMap(({ state, closed, touched, but }, index) => {
      const due =
        after === 'uninstalling'
          ? but !== 'of another workspace'
          : (state === 'open' ? touched : closed) > 180 &&
            but !== 'is held' &&
            but !== 'just changed';

      return due && but !== 'cannot be removed' ? [900 + index] : [];
    });
    const left =
      crowd + kept.filter(({ but }) => but === 'cannot be removed').length;

    return purged.length + left === 0
      ? NOTHING_PURGED
      : {
          purged,
          result:
            after === 'uninstalling' && left > 0
              ? 'PullRequestsNotPurgedError'
              : purged.length,
        };
  },
  driver: noting(async ({ after, crowd, kept }, observe) => {
    const pullRequests = new PullRequestsInMemory();
    const others = WorkspaceId.of('ws_2');
    const put = (
      number: number,
      { state, closed, touched, but }: Kept,
    ): void => {
      const stored = PullRequest.fromWebhook(
        but === 'of another workspace' ? others : WORKSPACE,
        snapshotOf({
          number,
          openedAt: daysAgo(400),
          state,
          closedAt: state === 'open' ? null : daysAgo(closed),
          updatedAt: daysAgo(touched),
        }),
        daysAgo(400),
      );

      if (!stored) {
        throw new Error('Not stored');
      }

      pullRequests.put(stored);

      if (but === 'cannot be removed') {
        pullRequests.stuck.add(stored.url.value);
      }

      if (but === 'is held') {
        pullRequests.busy.add(stored.url.value);
      }

      if (but === 'just changed') {
        pullRequests.touched.set(
          stored.url.value,
          stored.updateFrom(snapshotOf({ number, updatedAt: NOW })),
        );
      }
    };

    for (let number = 1; number <= crowd; number += 1) {
      put(100 + number, {
        state: 'closed',
        closed: 181,
        touched: 181,
        but: 'cannot be removed',
      });
    }

    kept.forEach((each, index) => {
      put(900 + index, each);
    });

    const before = pullRequests.all.map((each) => each.url.value);
    const logged: unknown[] = [];
    const sync = syncOver(pullRequests, NOW, connectedTo(WORKSPACE), {
      ...QUIET,
      error: (details) => logged.push(details),
    });
    const result = await thrownBy(() =>
      after === 'retention'
        ? sync.pastRetention()
        : sync.uninstalled(WORKSPACE),
    );
    const announced = pullRequests.events.flatMap((each) =>
      each instanceof PullRequestPurged ? [each.pullRequest.value] : [],
    );
    const gone = before.filter((each) => !pullRequests.at(each));

    observe(
      'logged',
      logged.filter((each) =>
        isDeepStrictEqual(each, {
          err: new Error('Database went away'),
          pullRequest: [...pullRequests.stuck][logged.indexOf(each)],
        }),
      ).length,
    );
    observe('purge', {
      purged: gone
        .map((each) => Number(each.split('/').pop()))
        .sort((one, other) => one - other),
      result,
    });
    observe(
      'announced',
      announced.length === gone.length &&
        gone.every((each) => announced.includes(each)),
    );
  }),
  check: ({ crowd, kept }, observations, expected): Verdict =>
    differs('error', 'no errors', seen(observations, 'error'), null) ??
    differs('purge', 'purged', seen(observations, 'purge'), expected) ??
    differs(
      'logged',
      'each failure is logged',
      seen(observations, 'logged'),
      crowd + kept.filter(({ but }) => but === 'cannot be removed').length,
    ) ??
    differs(
      'announced',
      'each is announced',
      seen(observations, 'announced'),
      true,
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
      name: 'one that is still kept is purged',
      law: 'purged',
      history: { enumerated: 0 },
      corrupt: saying('purge', { purged: [900], result: 1 }),
    },
    {
      name: 'a failure nobody sees',
      law: 'each failure is logged',
      history: { enumerated: 0 },
      corrupt: saying('logged', 1),
    },
    {
      name: 'a purge is not announced',
      law: 'each is announced',
      history: { enumerated: 1 },
      corrupt: saying('announced', false),
    },
  ],
});

// ---- 5. Writes that another one overtook ----

interface Writing {
  readonly conflicts: number;
  readonly connected: 'here' | 'to another workspace' | 'nowhere';
}

oracleProperty({
  id: 'overtaken-writes',
  law: {
    statement:
      'A write that another one overtook is tried again, three times in all, and then fails. Nothing is written for a workspace that no longer has the installation.',
    authority: `${SYNC_TESTS}: 'tries again where the record changed under it', 'records nothing once the workspace no longer has the installation the delivery came through'; and ATTEMPTS in pull-request-sync.service.ts.`,
    limits: 'Not a write that fails for another reason.',
  },
  owns: [
    'src/contexts/github/application/services/pull-request-sync.service.ts#PullRequestSync.retrying',
    'src/contexts/github/application/services/pull-request-sync.service.ts#PullRequestSync.changing',
  ],
  histories: [
    ...[0, 1, 2, 3, 4].map((conflicts): Writing => ({
      conflicts,
      connected: 'here',
    })),
    { conflicts: 0, connected: 'to another workspace' },
    { conflicts: 0, connected: 'nowhere' },
  ],
  label: ({ conflicts, connected }) =>
    `overtaken ${conflicts} times, connected ${connected}`,
  model: ({ conflicts, connected }) => ({
    title: connected === 'here' && conflicts < 3 ? 'Renamed' : 'Retry uploads',
    error: conflicts < 3 ? null : 'PullRequestVersionConflictError',
    left: Math.max(conflicts - 3, 0),
  }),
  driver: noting(async ({ conflicts, connected }, observe) => {
    const pullRequests = new PullRequestsInMemory();
    const workspace = {
      here: WORKSPACE,
      'to another workspace': WorkspaceId.of('ws_2'),
      nowhere: null,
    }[connected];

    await syncOver(pullRequests, NOW).updateDetails(FROM, snapshotOf());
    pullRequests.conflicts = conflicts;

    const error = await thrownBy(() =>
      syncOver(pullRequests, NOW, connectedTo(workspace)).updateDetails(
        FROM,
        snapshotOf({ title: 'Renamed', updatedAt: NOW }),
      ),
    );

    observe('written', {
      title: pullRequests.at(URL_7)?.title,
      error: error ?? null,
      left: pullRequests.conflicts,
    });
  }),
  check: (_history, observations, expected): Verdict =>
    differs('error', 'no errors', seen(observations, 'error'), null) ??
    differs(
      'written',
      'tried again',
      seen(observations, 'written'),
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
      name: 'it gives up at once',
      law: 'tried again',
      history: { enumerated: 1 },
      corrupt: saying('written', { title: 'Retry uploads', error: null }),
    },
  ],
});

// ---- 6. What a task keeps of a pull request it owns ----

const OWNED_TURNS = [
  'closes',
  'merges',
  'reopens',
  'reopens, unsaid when',
  'its close is routed',
] as const;

type OwnedTurn = (typeof OWNED_TURNS)[number];

const reopens = (turn: OwnedTurn): boolean =>
  turn === 'reopens' || turn === 'reopens, unsaid when';

oracleProperty({
  id: 'owned-pull-request',
  law: {
    statement:
      'A pull request that a task owns is open until it closes or merges, and open again once it reopens, which also forgets that its close was routed. A merge is final. It is settled while it is closed or its close was routed. It closed when it last did.',
    authority:
      "OwnedPullRequest in owned-pull-request.vo.ts, 'A merge after a close means it was reopened in between, though the task did not hear of it', the uses of its settled in task.aggregate.ts, and pull-request.aggregate.ts of the GitHub context: 'A reopen of a merged pull request, or older than the close of a closed one, is over, so it changes nothing.'",
    limits:
      'One pull request, heard of in order; work-task-pull-requests has every other order. What the task does about it is its own.',
  },
  owns: [
    'src/contexts/work/domain/value-objects/owned-pull-request.vo.ts#OwnedPullRequest.of',
    'src/contexts/work/domain/value-objects/owned-pull-request.vo.ts#OwnedPullRequest.open',
    'src/contexts/work/domain/value-objects/owned-pull-request.vo.ts#OwnedPullRequest.settled',
    'src/contexts/work/domain/value-objects/owned-pull-request.vo.ts#OwnedPullRequest.closed',
    'src/contexts/work/domain/value-objects/owned-pull-request.vo.ts#OwnedPullRequest.reopened',
    'src/contexts/work/domain/value-objects/owned-pull-request.vo.ts#OwnedPullRequest.routedClose',
  ],
  histories: sequences<OwnedTurn>(OWNED_TURNS, 4),
  label: (turns) => turns.join('; ') || 'nothing',
  model: (turns) => {
    const merged = turns.indexOf('merges');
    const since =
      turns
        .slice(0, merged < 0 ? turns.length : merged)
        .reduce((last, turn, index) => (reopens(turn) ? index : last), -1) + 1;
    const closed =
      merged >= 0
        ? merged
        : turns.lastIndexOf('closes') >= since
          ? turns.lastIndexOf('closes')
          : -1;
    const routed = turns.slice(since).includes('its close is routed');

    return {
      open: closed < 0,
      merged: merged >= 0,
      closedAt: closed < 0 ? null : daysAgo(8 - closed).toISOString(),
      routed,
      settled: closed >= 0 || routed,
    };
  },
  driver: noting((turns, observe) => {
    const kept = turns.reduce(
      (owned, turn, index) => {
        switch (turn) {
          case 'closes':
          case 'merges':
            return owned.closed(daysAgo(8 - index), turn === 'merges');
          case 'reopens':
            return owned.reopened(daysAgo(8 - index));
          case 'reopens, unsaid when':
            return owned.reopened(null);
          case 'its close is routed':
            return owned.routedClose({ merged: false, at: null });
        }
      },
      OwnedPullRequest.of(PullRequestUrl.of(URL_7), daysAgo(9)),
    );

    observe('owned', {
      open: kept.open,
      merged: kept.merged,
      closedAt: kept.closedAt?.toISOString() ?? null,
      routed: kept.closeRouted,
      settled: kept.settled,
    });
  }),
  check: (_turns, observations, expected): Verdict =>
    differs('error', 'no errors', seen(observations, 'error'), null) ??
    differs('owned', 'owned', seen(observations, 'owned'), expected) ??
    pass,
  calibrations: [
    {
      name: 'it fails',
      law: 'no errors',
      history: { enumerated: 0 },
      corrupt: saying('error', 'TypeError'),
    },
    {
      name: 'it closed by itself',
      law: 'owned',
      history: { enumerated: 0 },
      corrupt: saying('owned', { open: false }),
    },
  ],
});

// ---- 7. A stored version ----

oracleProperty({
  id: 'stored-version',
  law: {
    statement:
      'A pull request is read back at the version it was stored as, and one whose version is no whole number from 0 is refused.',
    authority:
      "PullRequest.rehydrate in pull-request.aggregate.ts: 'has an impossible version'.",
    limits: 'Only the version is checked.',
  },
  owns: [
    'src/contexts/github/domain/aggregates/pull-request.aggregate.ts#PullRequest.rehydrate',
  ],
  histories: [-1, -0.5, 0, 0.5, 1, 7],
  label: (version) => `version ${version}`,
  model: (version) =>
    Number.isInteger(version) && version >= 0
      ? version
      : 'InconsistentStateError',
  driver: noting(async (version, observe) => {
    const known = PullRequest.fromWebhook(WORKSPACE, snapshotOf(), NOW);

    observe(
      'version',
      await thrownBy(async () =>
        known ? rehydratedAt(known, version).version : null,
      ),
    );
  }),
  check: (_version, observations, expected): Verdict =>
    differs('error', 'no errors', seen(observations, 'error'), null) ??
    differs('version', 'version', seen(observations, 'version'), expected) ??
    pass,
  calibrations: [
    {
      name: 'it fails',
      law: 'no errors',
      history: { enumerated: 0 },
      corrupt: saying('error', 'TypeError'),
    },
    {
      name: 'an impossible version is read',
      law: 'version',
      history: { enumerated: 0 },
      corrupt: saying('version', -1),
    },
  ],
});

// ---- 8. Stored checks ----

interface StoredChecks {
  readonly pushed: boolean;
  readonly timed: boolean;
  // The commits that wait beside the latest, which is A.
  readonly elsewhere: readonly string[];
}

oracleProperty({
  id: 'stored-checks',
  law: {
    statement:
      'The checks of a pull request are read back as they were stored. Those that hold a commit twice, or the time of a push that never came, are refused.',
    authority:
      "PullRequestChecks.of in pull-request-checks.vo.ts: 'have the time of a push that never came' and 'hold a commit twice'.",
    limits: 'Up to two other commits.',
  },
  owns: [
    'src/contexts/github/domain/value-objects/pull-request-checks.vo.ts#PullRequestChecks.of',
  ],
  histories: [true, false].flatMap((pushed) =>
    [true, false].flatMap((timed) =>
      [[], ['B'], ['B', 'C'], ['A'], ['B', 'B']].map(
        (elsewhere): StoredChecks => ({ pushed, timed, elsewhere }),
      ),
    ),
  ),
  label: ({ pushed, timed, elsewhere }) =>
    `${pushed ? 'pushed' : 'not pushed'}, ${timed ? 'with' : 'without'} a time, beside ${elsewhere.join(', ') || 'none'}`,
  model: ({ pushed, timed, elsewhere }) =>
    (timed && !pushed) ||
    elsewhere.includes('A') ||
    new Set(elsewhere).size < elsewhere.length
      ? 'InconsistentStateError'
      : { pushed, pushedAt: timed ? NOW.toISOString() : null, elsewhere },
  driver: noting(async ({ pushed, timed, elsewhere }, observe) => {
    observe(
      'checks',
      await thrownBy(async () => {
        const checks = PullRequestChecks.of({
          head: 'A',
          pushed,
          suites: [],
          pushedAt: timed ? NOW : null,
          elsewhere: elsewhere.map((head) => ({
            head,
            suites: [],
            reruns: [],
          })),
        });

        return {
          pushed: checks.pushed,
          pushedAt: checks.pushedAt?.toISOString() ?? null,
          elsewhere: checks.elsewhere.map(({ head }) => head).sort(),
        };
      }),
    );
  }),
  check: (_history, observations, expected): Verdict =>
    differs('error', 'no errors', seen(observations, 'error'), null) ??
    differs(
      'checks',
      'stored checks',
      seen(observations, 'checks'),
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
      name: 'checks that may be stored are refused',
      law: 'stored checks',
      history: { enumerated: 0 },
      corrupt: saying('checks', 'InconsistentStateError'),
    },
  ],
});
