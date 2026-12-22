// What Spotlight asks GitHub about an open pull request: whether it merges into its base, and to run again
// the checks that failed on GitHub's side.
//
//   conflicts, conflicts                 // → a conflict is announced once
//   conflicts, push, conflicts           // → twice
//   asks, push, the old answer comes     // → ignored
//   checks fail, asked again, refused    // → the change gets the failed checks
//
// Each law is one the code states already, in its comments and plain tests; none is a new decision.
// The spaces are small, so every history in them runs.
import type { PullRequest } from '@github/domain/aggregates/pull-request.aggregate';
import { ChecksRerunRefused } from '@github/domain/events/checks-rerun-refused.event';
import { PullRequestConflicted } from '@github/domain/events/pull-request-conflicted.event';
import { MergeabilityRead } from '@github/domain/value-objects/mergeability-read.vo';
import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles';

import { noting, orders, saying, seen, sequences } from './histories';
import {
  FROM,
  NOW,
  PullRequestsInMemory,
  REPOSITORY,
  snapshotOf,
  syncOver,
  URL_7,
} from './pull-requests-in-memory';

const TESTS =
  'src/contexts/github/domain/aggregates/pull-request.aggregate.spec.ts';

const opened = async () => {
  const pullRequests = new PullRequestsInMemory();

  await syncOver(pullRequests, NOW).updateDetails(FROM, snapshotOf());
  pullRequests.events.length = 0;

  const change = async (
    by: (known: PullRequest) => PullRequest,
  ): Promise<void> => {
    const known = pullRequests.at(URL_7);
    if (!known) {
      throw new Error('Not stored');
    }

    const changed = by(known);

    if (changed !== known) {
      await pullRequests.save(changed);
    }
  };

  return { pullRequests, change };
};

const closing = (closedAt: Date) => ({
  repository: REPOSITORY,
  gitHubId: null,
  merge: null,
  closedAt,
});

// ---- 1. Whether it merges ----

type Turn =
  | 'merges'
  | 'conflicts'
  | 'conflicts, base moved'
  | 'unknown'
  | 'conflicts, names no branch'
  | 'says it closed'
  | 'a push, then the old answer'
  | 'the base moves'
  | 'no answer until later'
  | 'closes'
  | 'reopens'
  | 'is seen open';

const TURNS: readonly Turn[] = [
  'merges',
  'conflicts',
  'conflicts, base moved',
  'unknown',
  'conflicts, names no branch',
  'says it closed',
  'a push, then the old answer',
  'the base moves',
  'no answer until later',
  'closes',
  'reopens',
  'is seen open',
];

// Of the histories of three turns, those in which an answer follows a new ask.
const ASKED_ANEW: readonly Turn[] = [
  'a push, then the old answer',
  'the base moves',
  'closes',
  'reopens',
  'is seen open',
];

const ANSWERED: readonly Turn[] = [
  'conflicts',
  'conflicts, names no branch',
  'unknown',
];

const ANSWERS: Partial<
  Record<Turn, Partial<Parameters<typeof MergeabilityRead.of>[0]>>
> = {
  merges: { mergeable: true },
  conflicts: { mergeable: false },
  'conflicts, base moved': { mergeable: false, baseMoved: true },
  unknown: { mergeable: null },
  'conflicts, names no branch': { mergeable: false, branch: null, base: null },
  'says it closed': { state: 'closed', mergeable: false },
};

const answerOf = (turn: Turn): MergeabilityRead | null => {
  const answer = ANSWERS[turn];

  return answer
    ? MergeabilityRead.of({
        state: 'open',
        mergeable: null,
        branch: 'feat',
        base: 'main',
        ...answer,
      })
    : null;
};

const minutes = (count: number): Date =>
  new Date(NOW.getTime() + count * 60_000);

// Due to be asked: at which minute, and after how many unknown answers.
type Due = { readonly at: number; readonly unknown: number } | null;

interface Asked {
  readonly open: boolean;
  readonly mergeable: boolean | null;
  readonly base: string | null;
  readonly due: Due;
  readonly announced: readonly object[];
}

const LEFT_AFTER = 8;

// GitHub's answer to an ask that still holds, on an open pull request.
const answered = (now: Asked, answer: MergeabilityRead, at: number): Asked => {
  if (!now.open || answer.state !== 'open') {
    return { ...now, due: null };
  }

  if (answer.mergeable === null) {
    const unknown = (now.due?.unknown ?? 0) + 1;

    return {
      ...now,
      due:
        now.due === null || unknown === LEFT_AFTER
          ? null
          : { at: at + Math.min(0.5 * 2 ** (unknown - 1), 30), unknown },
    };
  }

  return {
    ...now,
    mergeable: answer.mergeable,
    base: answer.base ?? now.base,
    due: null,
    announced:
      answer.mergeable || now.mergeable === false
        ? now.announced
        : [
            ...now.announced,
            {
              branch: answer.branch ?? 'fix',
              base: answer.base ?? now.base ?? 'its base branch',
              baseMoved: answer.baseMoved,
              at,
            },
          ],
  };
};

// Each turn is a minute after the one before.
const asking = (turns: readonly Turn[]): Asked =>
  turns.reduce<Asked>(
    (now, turn, index) => {
      const at = index + 1;
      const answer = answerOf(turn);

      if (answer) {
        return answered(now, answer, at);
      }

      switch (turn) {
        case 'a push, then the old answer':
          return {
            ...now,
            mergeable: null,
            due: now.open ? { at, unknown: 0 } : null,
          };
        case 'the base moves':
          return now.open ? { ...now, due: { at, unknown: 0 } } : now;
        case 'no answer until later':
          return now.due ? { ...now, due: { ...now.due, at: at + 60 } } : now;
        case 'closes':
          return { ...now, open: false, due: null };
        // Even while it is known as open: its close was lost.
        case 'reopens':
          return {
            ...now,
            open: true,
            mergeable: null,
            due: { at, unknown: 0 },
          };
        // Another webhook shows it open: its reopening was lost.
        case 'is seen open':
          return now.open
            ? now
            : {
                ...now,
                open: true,
                mergeable: null,
                due: { at, unknown: 0 },
              };
        case 'merges':
        case 'conflicts':
        case 'conflicts, base moved':
        case 'unknown':
        case 'conflicts, names no branch':
        case 'says it closed':
          return now;
      }
    },
    {
      open: true,
      mergeable: null,
      base: null,
      due: { at: 0, unknown: 0 },
      announced: [],
    },
  );

oracleProperty({
  id: 'whether-it-merges',
  law: {
    statement:
      'A conflict is announced once while a pull request conflicts, and again once a push or a reopening asked anew. While it is open, GitHub is asked again after each push, base move and reopening, and ever later while it does not know, until eight unknown answers. An answer to an ask that a push overtook changes nothing.',
    authority:
      "PullRequest.readMergeability in pull-request.aggregate.ts: 'A conflict is raised once while the pull request conflicts…' and 'An answer to an earlier ask is stale…'; MergeabilityDue in mergeability-due.vo.ts; and the plain tests under 'mergeability'.",
    limits:
      'Not how often Spotlight looks for what is due, nor how it learns that the base moved.',
  },
  owns: [
    'src/contexts/github/domain/aggregates/pull-request.aggregate.ts#PullRequest.baseMoved',
    'src/contexts/github/domain/aggregates/pull-request.aggregate.ts#PullRequest.closing',
    'src/contexts/github/domain/aggregates/pull-request.aggregate.ts#PullRequest.raisesConflict',
    'src/contexts/github/domain/aggregates/pull-request.aggregate.ts#PullRequest.readMergeability',
    'src/contexts/github/domain/aggregates/pull-request.aggregate.ts#PullRequest.mergeabilityUnread',
    'src/contexts/github/domain/aggregates/pull-request.aggregate.ts#PullRequest.mergeabilityHeldUntil',
    'src/contexts/github/domain/aggregates/pull-request.aggregate.ts#PullRequest.mergeabilityAsked',
    'src/contexts/github/domain/aggregates/pull-request.aggregate.ts#PullRequest.recordPush',
    'src/contexts/github/domain/aggregates/pull-request.aggregate.ts#PullRequest.reopenedBy',
    'src/contexts/github/domain/aggregates/pull-request.aggregate.ts#PullRequest.updateFrom',
  ],
  histories: [
    ...sequences(TURNS, 2),
    ...TURNS.flatMap((first) =>
      ASKED_ANEW.flatMap((then) =>
        ANSWERED.map((last): readonly Turn[] => [first, then, last]),
      ),
    ),
    Array.from({ length: 9 }, (): Turn => 'unknown'),
  ],
  label: (turns) => turns.join('; ') || 'nothing',
  model: (turns) => ({
    ...asking(turns),
    raises: turns.flatMap((turn, index) => {
      const answer = answerOf(turn);
      const { open, mergeable } = asking(turns.slice(0, index));

      return answer
        ? [
            open &&
              answer.state === 'open' &&
              answer.mergeable === false &&
              mergeable !== false,
          ]
        : [];
    }),
  }),
  driver: noting(async (turns, observe) => {
    const { pullRequests, change } = await opened();
    const raises: boolean[] = [];

    for (const [index, turn] of turns.entries()) {
      const now = minutes(index + 1);
      const answer = answerOf(turn);

      if (answer) {
        raises.push(pullRequests.at(URL_7)?.raisesConflict(answer) ?? false);
        await change((known) => known.readMergeability(answer, now));
      }

      if (turn === 'a push, then the old answer') {
        const asked = pullRequests.at(URL_7)?.mergeabilityDue ?? null;
        const old = MergeabilityRead.of({
          state: 'open',
          mergeable: false,
          branch: 'feat',
          base: 'old',
        });

        await change((known) =>
          known.recordPush({
            repository: REPOSITORY,
            head: `abc${index}`,
            baseTip: 'def',
            pushedBy: null,
            byBot: false,
            pushedAt: now,
          }),
        );

        if (asked) {
          await change((known) => known.readMergeability(old, now, asked));
          await change((known) => known.mergeabilityUnread(now, asked));
        }
      }

      if (turn === 'the base moves') {
        await change((known) => known.baseMoved(now));
      }

      if (turn === 'no answer until later') {
        await change((known) =>
          known.mergeabilityHeldUntil(minutes(index + 61)),
        );
      }

      if (turn === 'closes') {
        await change((known) => known.closedBy(closing(now)));
      }

      if (turn === 'is seen open') {
        await change((known) =>
          known.updateFrom(snapshotOf({ updatedAt: now })),
        );
      }

      if (turn === 'reopens') {
        await change((known) =>
          known.reopenedBy({
            repository: REPOSITORY,
            gitHubId: null,
            reopenedAt: now,
          }),
        );
      }
    }

    const row = pullRequests.at(URL_7);
    const due = row?.mergeabilityDue;

    observe('asked', {
      open: row?.state === 'open',
      mergeable: row?.mergeable ?? null,
      base: row?.base ?? null,
      due: due
        ? {
            at: (due.at.getTime() - NOW.getTime()) / 60_000,
            unknown: due.unknownReads,
          }
        : null,
      announced: pullRequests.events.flatMap((each) =>
        each instanceof PullRequestConflicted
          ? [
              {
                branch: each.branch,
                base: each.base,
                baseMoved: each.baseMoved,
                at: (each.at.getTime() - NOW.getTime()) / 60_000,
              },
            ]
          : [],
      ),
      raises,
    });
  }),
  check: (_turns, observations, expected): Verdict =>
    differs('error', 'no errors', seen(observations, 'error'), null) ??
    differs(
      'asked',
      'whether it merges',
      seen(observations, 'asked'),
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
      law: 'whether it merges',
      history: { enumerated: 0 },
      corrupt: saying('asked', { open: true, mergeable: true }),
    },
  ],
});

// ---- 2. Checks that failed on GitHub's side ----

type RerunTurn =
  | 'fails'
  | 'fails later'
  | 'passes'
  | 'is asked'
  | 'is refused'
  | 'the later one is refused'
  | 'closes';

const HEAD = 'a'.repeat(40);
const OTHER = 2;

const rerunOf = (suite: number, failedAt: number) => ({
  suite,
  runs: [suite],
  checks: [`check ${suite}`],
  failedAt: minutes(failedAt),
  dueAt: minutes(failedAt + 1),
});

const FAILURES: Partial<Record<RerunTurn, number>> = {
  fails: 1,
  'fails later': 5,
  'is refused': 1,
  'the later one is refused': 5,
};

interface Reruns {
  readonly open: boolean;
  readonly passed: boolean;
  readonly rerun: { readonly failedAt: number; readonly asked: boolean } | null;
  readonly refused: number;
}

const rerunning = (turns: readonly RerunTurn[]): Reruns =>
  turns.reduce<Reruns>(
    (now, turn) => {
      const failedAt = FAILURES[turn] ?? 0;

      switch (turn) {
        case 'fails':
        case 'fails later':
          return now.open &&
            (now.rerun?.failedAt ?? 0) < failedAt &&
            !(now.passed && failedAt < 3)
            ? { ...now, rerun: { failedAt, asked: false } }
            : now;
        case 'passes':
          return {
            ...now,
            passed: true,
            rerun: now.rerun && now.rerun.failedAt < 3 ? null : now.rerun,
          };
        case 'is asked':
          return now.open && now.rerun
            ? { ...now, rerun: { ...now.rerun, asked: true } }
            : now;
        case 'closes':
          return { ...now, open: false };
        case 'is refused':
        case 'the later one is refused':
          return now.rerun?.asked && now.rerun.failedAt === failedAt
            ? { ...now, rerun: null, refused: now.refused + 1 }
            : now;
      }
    },
    { open: true, passed: false, rerun: null, refused: 0 },
  );

// GitHub sends a refused failure again only by hand, and whether to ask again then is not decided.
const legal = (turns: readonly RerunTurn[]): boolean =>
  turns.every(
    (turn, index) =>
      !turn.startsWith('fails') ||
      !turns
        .slice(0, index)
        .some(
          (each) =>
            each.endsWith('refused') && FAILURES[each] === FAILURES[turn],
        ),
  );

oracleProperty({
  id: 'asking-for-reruns',
  law: {
    statement:
      'While a pull request is open, a suite that failed on GitHub’s side is due to run again once its wait is over, is asked for once per failure, and is forgotten once it completes again. A later failure replaces an earlier one. When GitHub refuses one that was asked for, its checks are announced as failed after all, once.',
    authority: `${TESTS}, 'running again checks that failed on GitHub', and pull-request-checks.vo.spec.ts under the same name.`,
    limits: 'Not a failure that GitHub sends again after it refused its rerun.',
  },
  owns: [
    'src/contexts/github/domain/aggregates/pull-request.aggregate.ts#PullRequest.scheduleRerun',
    'src/contexts/github/domain/aggregates/pull-request.aggregate.ts#PullRequest.dueReruns',
    'src/contexts/github/domain/aggregates/pull-request.aggregate.ts#PullRequest.requestReruns',
    'src/contexts/github/domain/aggregates/pull-request.aggregate.ts#PullRequest.refuseRerun',
    'src/contexts/github/domain/value-objects/pull-request-checks.vo.ts#PullRequestChecks.rerunFirst',
    'src/contexts/github/domain/value-objects/pull-request-checks.vo.ts#PullRequestChecks.rerunning',
    'src/contexts/github/domain/value-objects/pull-request-checks.vo.ts#PullRequestChecks.rerunsDueBy',
    'src/contexts/github/domain/value-objects/pull-request-checks.vo.ts#PullRequestChecks.rerunsRequested',
    'src/contexts/github/domain/value-objects/pull-request-checks.vo.ts#PullRequestChecks.rerunRefused',
    'src/contexts/github/domain/value-objects/pull-request-checks.vo.ts#PullRequestChecks.withReruns',
    'src/contexts/github/domain/value-objects/pull-request-checks.vo.ts#asked',
    'src/contexts/github/domain/value-objects/pull-request-checks.vo.ts#scheduled',
    'src/contexts/github/domain/value-objects/pull-request-checks.vo.ts#knowsAtOrAfter',
  ],
  histories: ([false, true] as const).flatMap((beside) =>
    sequences<RerunTurn>(
      [
        'fails',
        'fails later',
        'passes',
        'is asked',
        'is refused',
        'the later one is refused',
        'closes',
      ],
      beside ? 3 : 4,
    )
      .filter(legal)
      .filter(
        (turns) =>
          turns.length < (beside ? 3 : 4) ||
          turns.join().startsWith('fails,is asked'),
      )
      .map((turns) => ({ beside, turns })),
  ),
  label: ({ beside, turns }) =>
    `${beside ? 'beside another: ' : ''}${turns.join(', ') || 'nothing'}`,
  model: ({ beside, turns }) => {
    const { open, rerun, refused } = rerunning(turns);
    const dueAt = rerun && !rerun.asked ? rerun.failedAt + 1 : null;
    const due = (at: number): number[] => [
      ...(open && dueAt !== null && dueAt <= at ? [1] : []),
      ...(open && beside && at >= 21 ? [OTHER] : []),
    ];

    return {
      due: { 1: due(1), 2: due(2), 6: due(6), 21: due(21) },
      kept: [
        ...(rerun ? [{ suite: 1, asked: rerun.asked }] : []),
        ...(beside ? [{ suite: OTHER, asked: false }] : []),
      ],
      refused: Array.from({ length: refused }, () => ['check 1']),
    };
  },
  driver: noting(async ({ beside, turns }, observe) => {
    const { pullRequests, change } = await opened();

    if (beside) {
      await change((known) => known.scheduleRerun(HEAD, rerunOf(OTHER, 20)));
    }

    for (const turn of turns) {
      const failedAt = FAILURES[turn] ?? 0;

      await change((known) => {
        switch (turn) {
          case 'fails':
          case 'fails later':
            return known.scheduleRerun(HEAD, rerunOf(1, failedAt));
          case 'passes':
            return known.reportCheckSuite({
              id: 1,
              head: HEAD,
              app: null,
              conclusion: 'success',
              completedAt: minutes(3),
            });
          case 'is asked':
            return known.requestReruns(
              known.dueReruns(minutes(10)).map(({ suite }) => suite),
              minutes(10),
            );
          case 'closes':
            return known.closedBy(closing(minutes(10)));
          case 'is refused':
          case 'the later one is refused':
            return known.refuseRerun(rerunOf(1, failedAt));
        }
      });
    }

    const row = pullRequests.at(URL_7);
    const due = (at: number): number[] =>
      (row?.dueReruns(minutes(at)) ?? [])
        .map(({ suite }) => suite)
        .sort((one, other) => one - other);

    observe('reruns', {
      due: { 1: due(1), 2: due(2), 6: due(6), 21: due(21) },
      kept: (row?.headChecks?.reruns ?? [])
        .map(({ suite, requestedAt }) => ({
          suite,
          asked: requestedAt !== null,
        }))
        .sort((one, other) => one.suite - other.suite),
      refused: pullRequests.events.flatMap((each) =>
        each instanceof ChecksRerunRefused ? [each.checks] : [],
      ),
    });
  }),
  check: (_history, observations, expected): Verdict =>
    differs('error', 'no errors', seen(observations, 'error'), null) ??
    differs('reruns', 'reruns', seen(observations, 'reruns'), expected) ??
    pass,
  calibrations: [
    {
      name: 'it fails',
      law: 'no errors',
      history: { enumerated: 0 },
      corrupt: saying('error', 'TypeError'),
    },
    {
      name: 'a rerun nobody scheduled',
      law: 'reruns',
      history: { enumerated: 0 },
      corrupt: saying('reruns', { kept: [{ suite: 1, asked: false }] }),
    },
  ],
});

// ---- 3. What the checks say ----

const REPORTS = {
  fails: { conclusion: 'failure', at: 1, failed: [] },
  'fails, with names': {
    conclusion: 'failure',
    at: 1,
    failed: ['test', 'lint'],
  },
  'fails, with other names': {
    conclusion: 'failure',
    at: 1,
    failed: ['build', 'lint'],
  },
  'fails again': { conclusion: 'failure', at: 2, failed: [] },
  'passes at last': { conclusion: 'success', at: 2, failed: [] },
  'another passes': { conclusion: 'success', at: 1, failed: [] },
} as const;

type Report = keyof typeof REPORTS;

oracleProperty({
  id: 'what-the-checks-say',
  law: {
    statement:
      'The checks of the head fail once a suite failed in its latest completion, or of two in one second the one heard of last, and pass once every suite passed. A failed suite says the names of its failed checks as the last report of that completion that named any did, and else its app, and else its id. A report that says nothing new changes nothing.',
    authority:
      "PullRequestChecks in pull-request-checks.vo.ts, and its plain tests: 'keeps the names when the same completion is reported again without them, whichever arrives first', 'forgets the names once the suite completes again', 'names a suite without an app by its id'.",
    limits:
      'The conclusions success and failure; head-checks.spec.ts covers the rest.',
  },
  owns: [
    'src/contexts/github/domain/value-objects/pull-request-checks.vo.ts#PullRequestChecks.first',
    'src/contexts/github/domain/value-objects/pull-request-checks.vo.ts#PullRequestChecks.state',
    'src/contexts/github/domain/value-objects/pull-request-checks.vo.ts#PullRequestChecks.failed',
    'src/contexts/github/domain/value-objects/pull-request-checks.vo.ts#PullRequestChecks.of',
    'src/contexts/github/domain/value-objects/pull-request-checks.vo.ts#withReport',
    'src/contexts/github/domain/value-objects/pull-request-checks.vo.ts#suiteOf',
    'src/contexts/github/domain/value-objects/pull-request-checks.vo.ts#sameSuite',
  ],
  histories: [
    ...orders<Report>([
      'fails',
      'fails, with names',
      'fails, with other names',
      'fails again',
      'passes at last',
    ]).map((reports) => ({ app: 'CI', reports })),
    ...orders<Report>(['fails', 'fails again', 'another passes']).map(
      (reports) => ({ app: null, reports }),
    ),
  ],
  label: ({ app, reports }) =>
    `${app ?? 'no app'}: ${reports.join('; ') || 'nothing'}`,
  model: ({ app, reports }) => {
    // The two of its last completion are in one second, so the one heard of last holds.
    const last = reports.filter((each) => REPORTS[each].at === 2).pop();
    const passed = last === 'passes at last';
    const again = last !== undefined;
    const named = reports.filter((each) => each.includes('names')).pop();
    const failing = !passed && reports.some((each) => each.startsWith('fails'));
    const names =
      named !== undefined && !again
        ? REPORTS[named].failed
        : [app ?? 'Check suite 1'];

    return {
      state: reports.length === 0 ? null : failing ? 'failing' : 'passing',
      failed: failing ? names : [],
      repeated: 0,
    };
  },
  driver: noting(async ({ app, reports }, observe) => {
    const { pullRequests, change } = await opened();
    const report = async (each: Report): Promise<void> => {
      const { conclusion, at, failed } = REPORTS[each];

      await change((known) =>
        known.reportCheckSuite({
          id: each === 'another passes' ? OTHER : 1,
          head: HEAD,
          app,
          conclusion,
          completedAt: minutes(at),
          failed,
        }),
      );
    };

    for (const each of reports) {
      await report(each);
    }

    const { writes } = pullRequests;
    const latest = reports.reduce<Report | null>(
      (before, each) =>
        before && REPORTS[before].at > REPORTS[each].at ? before : each,
      null,
    );

    if (latest) {
      await report(latest);
    }

    const checks = pullRequests.at(URL_7)?.headChecks;

    observe('checks', {
      state: checks?.state ?? null,
      failed: checks?.failed ?? [],
      repeated: pullRequests.writes - writes,
    });
  }),
  check: (_history, observations, expected): Verdict =>
    differs('error', 'no errors', seen(observations, 'error'), null) ??
    differs('checks', 'checks', seen(observations, 'checks'), expected) ??
    pass,
  calibrations: [
    {
      name: 'it fails',
      law: 'no errors',
      history: { enumerated: 0 },
      corrupt: saying('error', 'TypeError'),
    },
    {
      name: 'checks nobody reported',
      law: 'checks',
      history: { enumerated: 0 },
      corrupt: saying('checks', { state: 'passing', failed: [], repeated: 0 }),
    },
  ],
});

// ---- 4. The first that is heard of the checks ----

const ENDS = ['open', 'closed', 'merged'] as const;

oracleProperty({
  id: 'first-checks',
  law: {
    statement:
      'The first that is heard of a commit without its push, be it a completed suite or a rerun to ask for, is kept as of a commit nobody saw pushed, the rerun as not asked for yet. A suite is kept until the pull request merges, and a rerun only while it is open.',
    authority: `${TESTS}: 'keeps nothing for a pull request that merged, as it cannot open again', 'runs nothing again for a pull request that is no longer open'; and the comments on PullRequest.reportCheckSuite and scheduleRerun.`,
    limits: 'Only the first; the other oracles say what follows.',
  },
  owns: [
    'src/contexts/github/domain/aggregates/pull-request.aggregate.ts#PullRequest.reportCheckSuite',
    'src/contexts/github/domain/aggregates/pull-request.aggregate.ts#PullRequest.scheduleRerun',
    'src/contexts/github/domain/value-objects/pull-request-checks.vo.ts#PullRequestChecks.first',
    'src/contexts/github/domain/value-objects/pull-request-checks.vo.ts#PullRequestChecks.rerunFirst',
    'src/contexts/github/domain/value-objects/pull-request-checks.vo.ts#scheduled',
  ],
  histories: ENDS.flatMap((state) =>
    (['a suite', 'a rerun'] as const).map((heard) => ({ state, heard })),
  ),
  label: ({ state, heard }) => `${state}: ${heard}`,
  model: ({ state, heard }) => {
    const kept = heard === 'a suite' ? state !== 'merged' : state === 'open';

    return kept
      ? {
          head: HEAD,
          pushed: false,
          pushedAt: null,
          suites: heard === 'a suite' ? [1] : [],
          reruns: heard === 'a rerun' ? [{ suite: 1, requestedAt: null }] : [],
        }
      : null;
  },
  driver: noting(async ({ state, heard }, observe) => {
    const { pullRequests, change } = await opened();

    if (state !== 'open') {
      await change((known) =>
        known.closedBy({
          ...closing(minutes(0)),
          merge: state === 'merged' ? { commit: 'c'.repeat(40) } : null,
        }),
      );
    }

    const known = pullRequests.at(URL_7);
    const next =
      heard === 'a suite'
        ? known?.reportCheckSuite({
            id: 1,
            head: HEAD,
            app: null,
            conclusion: 'success',
            completedAt: minutes(1),
          })
        : known?.scheduleRerun(HEAD, rerunOf(1, 1));
    const checks = next?.headChecks ?? null;

    observe(
      'kept',
      checks && {
        head: checks.head,
        pushed: checks.pushed,
        pushedAt: checks.pushedAt?.toISOString() ?? null,
        suites: checks.suites.map(({ id }) => id),
        reruns: checks.reruns.map(({ suite, requestedAt }) => ({
          suite,
          requestedAt,
        })),
      },
    );
  }),
  check: (_history, observations, expected): Verdict =>
    differs('error', 'no errors', seen(observations, 'error'), null) ??
    differs('kept', 'the first', seen(observations, 'kept'), expected) ??
    pass,
  calibrations: [
    {
      name: 'it fails',
      law: 'no errors',
      history: { enumerated: 0 },
      corrupt: saying('error', 'TypeError'),
    },
    {
      name: 'the suite is lost',
      law: 'the first',
      history: { enumerated: 0 },
      corrupt: saying('kept', null),
    },
  ],
});
