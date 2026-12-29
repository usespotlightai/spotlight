// GitHub's word that a pull request was opened or merged can be lost. Every 10 minutes Spotlight asks for those that tasks wait on.
//
//   opened 11 minutes ago, merged since     // → asked for, and the merge reaches the task
//   pushed 11 minutes ago, no word of one   // → the branch is asked for, the task takes what is there, then its merge
//   GitHub is at its limit for a workspace  // → nothing more is asked for it until the next time
import { NoGitHubInstallationError } from '@github/application/errors/no-github-installation.error';
import { UpstreamLimitError } from '@shared-kernel/application/errors/upstream-limit.error';
import { UpstreamRefusalError } from '@shared-kernel/application/errors/upstream-refusal.error';
import { UpstreamError } from '@shared-kernel/application/errors/upstream.error';
import { FakeOutage } from '@shared-kernel/application/services/entries-apart.fake-spec';
import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles';

import { noting, saying, seen } from './histories';
import { asksGitHub, at, lostTask } from './lost-pull-requests';

const DAY = 24 * 60;

// In minutes from the first tick, and what GitHub has of the pull request.
const KINDS = {
  'opened 11 minutes ago, merged': { openedAt: -11, has: 'merged' },
  'opened 10 minutes ago, merged': { openedAt: -10, has: 'merged' },
  'opened 11 minutes ago, still open': { openedAt: -11, has: 'open' },
  'pushed 11 minutes ago, merged': { pushedAt: -11, has: 'merged' },
  'pushed 11 minutes ago, still open': { pushedAt: -11, has: 'open' },
  'pushed 11 minutes ago, none opened': { pushedAt: -11, has: 'none' },
  'pushed 5 minutes ago, merged': { pushedAt: -5, has: 'merged' },
  'pushed 3 days ago, merged': { pushedAt: -3 * DAY, has: 'merged' },
  'pushed 3 days ago and a bit, merged': {
    pushedAt: -3 * DAY - 1,
    has: 'merged',
  },
  'neither opened nor pushed': { has: 'none' },
} as const satisfies Record<
  string,
  {
    readonly openedAt?: number;
    readonly pushedAt?: number;
    readonly has: 'merged' | 'open' | 'none';
  }
>;

type Kind = keyof typeof KINDS;

const kinds: readonly Kind[] = [
  'opened 11 minutes ago, merged',
  'opened 10 minutes ago, merged',
  'opened 11 minutes ago, still open',
  'pushed 11 minutes ago, merged',
  'pushed 11 minutes ago, still open',
  'pushed 11 minutes ago, none opened',
  'pushed 5 minutes ago, merged',
  'pushed 3 days ago, merged',
  'pushed 3 days ago and a bit, merged',
  'neither opened nor pushed',
];

const FEW: readonly Kind[] = [
  'opened 11 minutes ago, merged',
  'opened 11 minutes ago, still open',
  'pushed 11 minutes ago, merged',
  'pushed 11 minutes ago, none opened',
];

const TROUBLES = {
  'the limit is reached': () => new UpstreamLimitError('GitHub', at(60), 403),
  'Spotlight keeps the limit for others': () =>
    new UpstreamLimitError('GitHub', at(60)),
  'too many requests': () => new UpstreamError('GitHub', '429', 429),
  'too many requests, as 403': () => new UpstreamError('GitHub', '403', 403),
  'no access to this one': () => new UpstreamError('GitHub', '403', 403, false),
  'no access': () => new UpstreamRefusalError('GitHub', 403),
  'an error': () => new UpstreamError('GitHub', '503', 503),
  'not connected': () => new NoGitHubInstallationError(),
  'a mistake of Spotlight': () => new TypeError('undefined'),
  'the database is gone': () => new FakeOutage(),
} as const;

type Trouble = keyof typeof TROUBLES;

const troubles: readonly Trouble[] = [
  'the limit is reached',
  'Spotlight keeps the limit for others',
  'too many requests',
  'too many requests, as 403',
  'no access to this one',
  'no access',
  'an error',
  'not connected',
  'a mistake of Spotlight',
  'the database is gone',
];

const FOR_THE_WORKSPACE: readonly Trouble[] = troubles.slice(0, 4);

interface History {
  // Two tasks of one workspace, and one of another.
  readonly tasks: readonly [Kind, Kind, Kind];
  // What GitHub answers to the first or second question of all, instead.
  readonly trouble: { readonly is: Trouble; readonly at: 1 | 2 | 3 } | null;
  // The first task is changed by another just as it takes its pull request.
  readonly isChangedFirst: boolean;
}

const threeOf = (each: readonly Kind[]): readonly History['tasks'][] =>
  each.flatMap((one) =>
    each.flatMap((two) =>
      each.map((three): History['tasks'] => [one, two, three]),
    ),
  );

const histories: readonly History[] = [
  ...threeOf(kinds).map((tasks) => ({
    tasks,
    trouble: null,
    isChangedFirst: false,
  })),
  ...threeOf(FEW).flatMap((tasks) => [
    { tasks, trouble: null, isChangedFirst: true },
    ...troubles.flatMap((is) =>
      ([1, 2, 3] as const).map((nth) => ({
        tasks,
        trouble: { is, at: nth },
        isChangedFirst: false,
      })),
    ),
  ]),
];

// One of each workspace before a second of any.
const inTurns = (isDue: (index: number) => boolean): readonly number[] =>
  (isDue(0) ? [0, 2, 1] : [1, 2]).filter(isDue);

const WORKSPACES = ['ws_1', 'ws_1', 'ws_2'] as const;

const TICKS = [0, 10, 20] as const;

interface Known {
  readonly openedAt: number | null;
  readonly pushedAt: number | null;
  readonly has: 'merged' | 'open' | 'none';
  readonly isApplied: boolean;
}

const NOTHING: Known = {
  openedAt: null,
  pushedAt: null,
  has: 'none',
  isApplied: false,
};

const owed = ({ tasks, trouble, isChangedFirst }: History) => {
  const known: Known[] = tasks.map((kind) => {
    const facts: { openedAt?: number; pushedAt?: number; has: Known['has'] } =
      KINDS[kind];

    return {
      openedAt: facts.openedAt ?? null,
      pushedAt: facts.pushedAt ?? null,
      has: facts.has,
      isApplied: false,
    };
  });
  const factsOf = (index: number): Known => known[index] ?? NOTHING;
  let asks = 0;
  let isChanged = isChangedFirst;

  const ticks = TICKS.map((now) => {
    const asked: string[] = [];
    const spent = new Set<string>();
    const over: Trouble[] = [];
    let news = 0;

    // Whether GitHub answered.
    const ask = (index: number, what: string): boolean => {
      asks += 1;
      asked.push(`${what} of task_${index + 1}`);

      if (trouble?.at !== asks) {
        return true;
      }
      if (
        FOR_THE_WORKSPACE.includes(trouble.is) ||
        trouble.is === 'no access'
      ) {
        spent.add(WORKSPACES[index] ?? '');
      }
      if (trouble.is === 'the database is gone') {
        over.push(trouble.is);
      }

      return false;
    };
    const mayAsk = (index: number): boolean =>
      over.length === 0 && !spent.has(WORKSPACES[index] ?? '');
    const change = (index: number, part: Partial<Known>): void => {
      known[index] = { ...factsOf(index), ...part };
    };

    const isWaitedOn = (index: number): boolean => {
      const { openedAt, isApplied } = factsOf(index);

      return openedAt !== null && openedAt < now - 10 && !isApplied;
    };
    const isPushed = (index: number): boolean => {
      const { openedAt, pushedAt } = factsOf(index);

      return (
        openedAt === null &&
        pushedAt !== null &&
        pushedAt >= now - 3 * DAY &&
        pushedAt < now - 10
      );
    };

    for (const index of inTurns(isWaitedOn)) {
      if (
        mayAsk(index) &&
        ask(index, 'the pull request') &&
        factsOf(index).has === 'merged'
      ) {
        change(index, { isApplied: true });
        news += 1;
      }
    }
    for (const index of inTurns(isPushed)) {
      const { has } = factsOf(index);

      if (!mayAsk(index) || !ask(index, 'the branch') || has === 'none') {
        continue;
      }
      if (index === 0 && isChanged) {
        // Another tick asks again.
        isChanged = false;
        continue;
      }
      change(index, { openedAt: now });

      if (ask(index, 'the pull request')) {
        change(index, { isApplied: has === 'merged' });
        news += 1;
      }
    }

    return { asked, news: over[0] ?? news };
  });

  return {
    ticks,
    // Only what is no trouble with GitHub, nor another's change.
    faults:
      trouble?.is === 'a mistake of Spotlight' && asks >= trouble.at ? 1 : 0,
    owning: known.flatMap(({ openedAt }, index) =>
      openedAt === null ? [] : [`task_${index + 1}`],
    ),
  };
};

oracleProperty({
  id: 'work-found-pull-requests',
  law: {
    statement:
      'Every 10 minutes Spotlight asks GitHub for each pull request that a task has waited on for more than 10 minutes, and for each branch pushed between 10 minutes and 3 days ago for which it knows none. A task takes the one that is there before its merge is applied, and each merge is applied once. Once GitHub is at its limit for a workspace or gives no access to it, that workspace is asked for no more until the next tick, and the others go on. Any other trouble with one task holds up no other, except that the database is gone, and only a mistake of Spotlight is reported as one. A task that another changed first is asked for again.',
    authority:
      "reconcile-task-pull-requests.service.ts: 'This asks GitHub about the open pull requests the tasks wait on, and about the branches they pushed with no pull request known, and applies what GitHub never reported', 'GitHub’s allowance is each workspace’s own, so one that spent it is left for the next tick', 'The task takes the pull request first, so the close that reconciling it then applies reaches the task' and 'Another writer of the task was first: no fault of the task, so the next tick asks about it again.'",
    limits:
      'Three tasks without a run, on one line with one repository. The database’s choice of tasks is a stand-in: which it leaves out, and that it asks for old pushes less often, is in task-pull-request-reconciliation.e2e-spec. What a merge then does to a task is not here. Trouble comes once.',
  },
  owns: [
    'src/contexts/work/application/services/reconcile-task-pull-requests.service.ts#ReconcileTaskPullRequests.reconcile',
    'src/contexts/work/domain/aggregates/task.aggregate.ts#Task.pullRequestsAwaitedSince',
    'src/contexts/work/domain/aggregates/task.aggregate.ts#Task.branchPushesAwaitingPullRequest',
    'src/contexts/work/domain/aggregates/task.aggregate.ts#Task.recordFoundBranchPullRequest',
  ],
  histories,
  label: ({ tasks: [one, two, three], trouble, isChangedFirst }) =>
    `${one}; ${two}; elsewhere ${three}${trouble ? `; at question ${trouble.at}, ${trouble.is}` : ''}${isChangedFirst ? '; the first is changed by another' : ''}`,
  model: owed,
  driver: noting(
    async ({ tasks, trouble, isChangedFirst }: History, observe) => {
      let asks = 0;
      let asked: string[] = [];
      let isChanged = isChangedFirst;
      const idsOf = (which: (kind: Kind) => boolean): ReadonlySet<string> =>
        new Set(
          tasks.flatMap((kind, index) =>
            which(kind) ? [`task_${index + 1}`] : [],
          ),
        );
      const { tick, owning, faults } = asksGitHub({
        tasks: tasks.map((kind, index) => {
          const { has: _has, ...facts } = KINDS[kind];

          return lostTask({
            id: `task_${index + 1}`,
            workspace: WORKSPACES[index] ?? '',
            ...facts,
          });
        }),
        closed: idsOf((kind) => KINDS[kind].has === 'merged'),
        onGitHub: idsOf((kind) => KINDS[kind].has !== 'none'),
        answering: (each) => {
          asks += 1;
          asked.push(
            `${each.for === 'its branch' ? 'the branch' : 'the pull request'} of ${each.task}`,
          );

          if (trouble?.at === asks) {
            throw TROUBLES[trouble.is]();
          }
        },
        isChangedFirst: (id) => {
          const isFirst = id === 'task_1' && isChanged;

          isChanged &&= !isFirst;

          return isFirst;
        },
      });
      const ticks: unknown[] = [];

      for (const now of TICKS) {
        asked = [];

        const news = await tick(now).catch((error: unknown) => {
          if (error instanceof FakeOutage) {
            return 'the database is gone';
          }
          throw error;
        });

        ticks.push({ asked, news });
      }

      observe('outcome', { ticks, owning: owning(), faults: faults() });
    },
  ),
  check: (_history, observations, expected): Verdict =>
    differs('error', 'no errors', seen(observations, 'error'), null) ??
    differs(
      'outcome',
      'what GitHub never told of is found',
      seen(observations, 'outcome'),
      expected,
    ) ??
    pass,
  calibrations: [
    {
      name: 'it fails',
      law: 'no errors',
      history: { enumerated: 0 },
      corrupt: saying('error', 'Error'),
    },
    {
      name: 'nothing is said',
      law: 'what GitHub never told of is found',
      history: { enumerated: 0 },
      corrupt: saying('outcome', null),
    },
  ],
});
