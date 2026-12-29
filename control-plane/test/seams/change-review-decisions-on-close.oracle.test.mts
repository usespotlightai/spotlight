// Which decisions of a task show as its pull requests close, reopen and merge. GitHub's events come in any order, and
// Work can hear of them before or after change review does.
//
//   api closed, api reopened           // → every decision shows again
//   the reopening heard before the close  // → the same
import type { WorkPort } from '@change-review/application/ports/work.port';
import { FollowPullRequests } from '@change-review/application/services/follow-pull-requests.service';
import { DecisionSet } from '@change-review/domain/aggregates/decision-set.aggregate';
import { Decision } from '@change-review/domain/entities/decision.entity';
import type { DecisionSetRepository } from '@change-review/domain/repositories/decision-set.repository';
import { DecisionId } from '@change-review/domain/value-objects/decision-id.vo';
import { DecisionSetId } from '@change-review/domain/value-objects/decision-set-id.vo';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { PullRequestUrl } from '@shared-kernel/domain/value-objects/pull-request-url.vo';
import { Repository } from '@shared-kernel/domain/value-objects/repository.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles';

import { noting, orders, saying, seen, sequences } from './histories';

const at = (minute: number): Date =>
  new Date(Date.UTC(2026, 8, 21, 10, minute));
const TASK = TaskId.of('task_1');
const RUN = RunId.of('run_1');
const LATER_RUN = RunId.of('run_2');
const WORKSPACE = WorkspaceId.of('ws_1');

const PULLS = ['api', 'docs'] as const;

type Pull = (typeof PULLS)[number];

const URLS: Readonly<Record<Pull, PullRequestUrl>> = {
  api: PullRequestUrl.of('https://github.com/acme/api/pull/7'),
  docs: PullRequestUrl.of('https://github.com/acme/docs/pull/3'),
};
const NEXT_API = PullRequestUrl.of('https://github.com/acme/api/pull/8');

// The repositories each decision is on.
const DECISIONS = {
  'on api': ['api'],
  'on docs': ['docs'],
  'on both': ['api', 'docs'],
  'on neither': ['tools'],
  // Recorded after everything happened, before any of it was heard.
  'later on api': ['api'],
  // Recorded before anything happened, and again by a later run as the one above.
  'again on api': ['api'],
} as const satisfies Record<string, readonly string[]>;
const DECISION_NAMES = [
  'on api',
  'on docs',
  'on both',
  'on neither',
  'later on api',
  'again on api',
] as const;

type State = 'open' | 'closed' | 'merged';

// GitHub gives times in whole seconds: every close and reopening of a pull request falls in one, and only the places the
// GitHub context tells them at put them in order.
const SECOND = at(1);
const placeOf = ({ minute }: Happening): Date =>
  new Date(SECOND.getTime() + minute);

interface Happening {
  readonly pull: Pull;
  readonly what: 'closed' | 'reopened' | 'merged';
  readonly minute: number;
}

const STEPS = ['api', 'docs', 'api merged', 'docs merged'] as const;

// A pull request closes and reopens in turn, and only an open one merges.
const timelineOf = (
  steps: readonly (typeof STEPS)[number][],
): readonly Happening[] | null => {
  const states: Record<Pull, State> = { api: 'open', docs: 'open' };
  const happened: Happening[] = [];

  for (const [index, step] of steps.entries()) {
    const pull = step.startsWith('api') ? 'api' : 'docs';
    const merges = step.endsWith('merged');
    const was = states[pull];

    if (was === 'merged' || (merges && was === 'closed')) {
      return null;
    }

    const what = merges ? 'merged' : was === 'open' ? 'closed' : 'reopened';

    states[pull] = what === 'reopened' ? 'open' : what;
    happened.push({ pull, what, minute: index + 1 });
  }

  return happened;
};

const statesAfter = (
  timeline: readonly Happening[],
): Readonly<Record<Pull, State>> => {
  const states: Record<Pull, State> = { api: 'open', docs: 'open' };

  for (const { pull, what } of timeline) {
    states[pull] = what === 'reopened' ? 'open' : what;
  }

  return states;
};

interface History {
  readonly timeline: readonly Happening[];
  readonly heard: readonly Happening[];
  // Whether Work heard everything first, or nothing yet.
  readonly workKnows: boolean;
  // Whether a run records the decisions before anything happened, or only after everything was heard. Then the next
  // pull request of api closes unmerged.
  readonly decided: 'before' | 'after';
}

const HISTORIES: readonly History[] = sequences(STEPS, 4)
  .flatMap((steps) => {
    const timeline = timelineOf(steps);

    return timeline ? [timeline] : [];
  })
  .flatMap((timeline) =>
    [
      ...orders(timeline).filter((each) => each.length === timeline.length),
      // The first one comes again at the end.
      ...(timeline.length > 1 ? [[...timeline, timeline[0]]] : []),
    ].flatMap((heard) =>
      [true, false].flatMap((workKnows) =>
        (['before', 'after'] as const).map((decided) => ({
          timeline,
          heard,
          workKnows,
          decided,
        })),
      ),
    ),
  );

oracleProperty({
  id: 'change-review-decisions-on-close',
  law: {
    statement:
      'Once every event is heard, in whatever order, the decisions of a task that show are those on a repository whose pull request is open or merged, and those on neither repository while any pull request of the task is open or one has merged. One withdrawn when its pull request closed is back when it reopens, or merges. One recorded after the pull requests closed shows, also when an earlier run had recorded it before. The decisions on a repository that merged are merged with its commit. A pull request that closed or merged before the task had any decision carries none of them, and merges none: they go with the next one that closes, and all of them once none of the task is open.',
    authority:
      "Decided on 2026-12-23: closing unmerged hides that repository's decisions, reopening shows the same ones, disputes included, and a later merge marks them merged. follow-pull-requests.service.spec.ts: 'withdraws them when the last open pull request of the task closes unmerged' and 'withdraws only the decisions of the repository whose pull request closed unmerged first'. decision-set.aggregate.spec.ts: 'keeps a decision that is also on a repository still open', 'withdraws what is recorded later with the next pull request only' and 'merges nothing with a merge, and leaves the merge to the next pull request'.",
    limits:
      'One pull request in each repository, and another of api only once every other event was heard. No run records a decision between the events: decision-set.aggregate.spec.ts has one recorded between a merge and its event. The GitHub context tells no two closes or reopenings of a pull request at one place; events from before it told their places can have the same time, and then the one heard first stays.',
  },
  owns: [
    'src/contexts/change-review/application/services/follow-pull-requests.service.ts#FollowPullRequests.closed',
    'src/contexts/change-review/application/services/follow-pull-requests.service.ts#FollowPullRequests.reopened',
    'src/contexts/change-review/domain/aggregates/decision-set.aggregate.ts#DecisionSet.closedUnmerged',
    'src/contexts/change-review/domain/aggregates/decision-set.aggregate.ts#DecisionSet.reopened',
    'src/contexts/change-review/domain/aggregates/decision-set.aggregate.ts#DecisionSet.merge',
    'src/contexts/change-review/domain/aggregates/decision-set.aggregate.ts#DecisionSet.leaves',
    'src/contexts/change-review/domain/aggregates/decision-set.aggregate.ts#DecisionSet.restoredBy',
    'src/contexts/change-review/domain/value-objects/followed-pull-request.vo.ts#FollowedPullRequest.closed',
    'src/contexts/change-review/domain/value-objects/followed-pull-request.vo.ts#FollowedPullRequest.reopened',
    'src/contexts/change-review/domain/value-objects/followed-pull-request.vo.ts#FollowedPullRequest.mergedAt',
  ],
  histories: HISTORIES,
  label: ({ heard, workKnows, decided }) =>
    `${heard.map((each) => `${each.pull} ${each.what} at ${each.minute}`).join('; ') || 'nothing'}${workKnows ? ', Work first' : ''}, decided ${decided}`,
  resolve: (history) => history,
  model: ({ timeline, decided }) => {
    const states = statesAfter(timeline);
    const lives = PULLS.filter((pull) =>
      decided === 'before'
        ? states[pull] !== 'closed'
        : states[pull] === 'open',
    );
    const shown = DECISION_NAMES.filter((name) => {
      const on = PULLS.filter((pull) =>
        DECISIONS[name].some((each) => each === pull),
      );

      if (
        decided === 'before' &&
        (name === 'later on api' || name === 'again on api')
      ) {
        return true;
      }

      // A decision on docs alone, recorded after its pull request closed, waits for the next one of docs.
      if (decided === 'after' && !on.includes('api')) {
        return lives.length > 0;
      }

      return on.length > 0
        ? on.some((pull) => lives.includes(pull))
        : lives.length > 0;
    });

    return {
      shown,
      merged: PULLS.map((pull) =>
        decided === 'before' && states[pull] === 'merged'
          ? shown.filter((name) =>
              DECISIONS[name].some((each) => each === pull),
            )
          : [],
      ),
    };
  },
  driver: noting(async ({ timeline, heard, workKnows, decided }, observe) => {
    const decision = (
      name: (typeof DECISION_NAMES)[number],
      run: RunId,
      minute: number,
    ): Decision =>
      Decision.of(
        DecisionId.of(`${name} ${run.value}`),
        run,
        {
          kind: 'limitation',
          title: name,
          why: 'Backoff is not in the client yet.',
          alternatives: [],
          paths: DECISIONS[name].map((each) => `${each}/src/uploads.ts`),
        },
        at(minute),
      );
    const deciding = (set: DecisionSet | null): DecisionSet =>
      (
        set ??
        DecisionSet.open({
          id: DecisionSetId.of('set_1'),
          taskId: TASK,
          workspaceId: WORKSPACE,
        })
      )
        .recordFromRun(
          RUN,
          DECISION_NAMES.map((name) =>
            decision(
              name,
              RUN,
              name === 'later on api' || decided === 'after' ? 50 : 0,
            ),
          ),
        )
        .recordFromRun(LATER_RUN, [decision('again on api', LATER_RUN, 50)]);
    const stored: { set: DecisionSet | null } = {
      set: decided === 'before' ? deciding(null) : null,
    };
    const known = statesAfter(workKnows ? timeline : []);
    const service = new FollowPullRequests(
      partial<WorkPort>({
        taskWithPullRequest: async () => ({
          id: TASK,
          workspaceId: WORKSPACE,
          teamId: null,
          pullRequests: [
            ...PULLS.map((pull) => URLS[pull]),
            ...(decided === 'after' ? [NEXT_API] : []),
          ],
          openPullRequests: [
            ...PULLS.filter((pull) => known[pull] === 'open').map(
              (pull) => URLS[pull],
            ),
            ...(decided === 'after' && !workKnows ? [NEXT_API] : []),
          ],
          reviewedPullRequest: null,
          reviewing: false,
          currentRunId: null,
          working: false,
        }),
      }),
      partial<DecisionSetRepository>({
        forTask: async () => stored.set,
        add: async (set: DecisionSet) => {
          stored.set = set;
        },
        save: async (set: DecisionSet) => {
          stored.set = set;
        },
      }),
      { inTransaction: (work) => work() },
      { generate: () => 'set_1' },
      { now: () => at(59), sleep: async () => undefined },
    );

    for (const happening of heard) {
      const { pull, what } = happening;

      await (what === 'reopened'
        ? service.reopened({
            workspaceId: WORKSPACE,
            pullRequest: URLS[pull],
            reopenedAt: SECOND,
            stateAt: placeOf(happening),
          })
        : service.closed({
            workspaceId: WORKSPACE,
            pullRequest: URLS[pull],
            repository: Repository.of(`acme/${pull}`),
            merge: what === 'merged' ? { commit: 'c'.repeat(40) } : null,
            closedAt: SECOND,
            stateAt: placeOf(happening),
          }));
    }

    if (decided === 'after') {
      stored.set = deciding(stored.set);
      await service.closed({
        workspaceId: WORKSPACE,
        pullRequest: NEXT_API,
        repository: Repository.of('acme/api'),
        merge: null,
        closedAt: at(55),
        stateAt: at(55),
      });
    }

    const { set } = stored;

    observe('decisions', {
      shown: set?.decisions.map((each) => each.title),
      merged: PULLS.map((pull) =>
        set?.mergedIn(Repository.of(`acme/${pull}`)).map((each) => each.title),
      ),
    });
  }),
  check: (_history, observations, expected): Verdict =>
    differs('error', 'no errors', seen(observations, 'error'), null) ??
    differs(
      'decisions',
      'shown while their pull request is open or merged',
      seen(observations, 'decisions'),
      expected,
    ) ??
    pass,
  calibrations: [
    {
      name: 'it fails',
      law: 'no errors',
      history: { enumerated: 1 },
      corrupt: saying('error', 'Error'),
    },
    {
      name: 'nothing is told',
      law: 'shown while their pull request is open or merged',
      history: { enumerated: 1 },
      corrupt: saying('decisions', 'nothing'),
    },
  ],
});
