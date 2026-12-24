// The pull requests of a task as one, whatever order they are read in.
//
//   one merged, one open    // → open, shown as the open one
//   one merged, one closed  // → closed
import { taskPullRequestsOf } from '@insights/domain/services/task-pull-requests';
import { TEAM, WORKSPACE } from '@insights/runs.fake-spec';
import { PullRequestUrl } from '@shared-kernel/domain/value-objects/pull-request-url.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles';

import { noting, orders, saying, seen } from './histories';

const at = (hour: number): Date => new Date(Date.UTC(2026, 8, 30, hour));

// By number: when each was opened and closed.
const PULL_REQUESTS = {
  'merged 1': { number: 1, state: 'merged', from: 1, to: 9 },
  'merged 2': { number: 2, state: 'merged', from: 2, to: 6 },
  'closed 3': { number: 3, state: 'closed', from: 3, to: 7 },
  'open 4': { number: 4, state: 'open', from: 4, to: null },
  'open 5': { number: 5, state: 'open', from: 5, to: null },
  'merged 8': { number: 8, state: 'merged', from: 8, to: 10 },
} as const;

const NAMES = [
  'merged 1',
  'merged 2',
  'closed 3',
  'open 4',
  'open 5',
  'merged 8',
] as const satisfies readonly (keyof typeof PULL_REQUESTS)[];

oracleProperty({
  id: 'insights-task-pull-requests',
  law: {
    statement:
      'The pull requests of a task are open while any is, merged only when all are, and closed otherwise. They opened when the first did and closed when the last did. The newest is shown, or the newest open one while any is open.',
    authority:
      "pull-request-record.aggregate.spec.ts, on the combined state of a task's pull requests, and pull-request-delivery.spec.ts: 'counts the merged pull request of a task whose other pull request closed unmerged'. run-tally.spec.ts: 'counts each task whose pull requests all merged once'.",
    limits: 'Not pull requests opened at the same moment.',
  },
  owns: [
    'src/contexts/insights/domain/services/task-pull-requests.ts#taskPullRequestsOf',
    'src/contexts/insights/domain/services/task-pull-requests.ts#combinedStateOf',
  ],
  histories: orders(NAMES),
  label: (names) => names.join(', ') || 'none',
  resolve: (names) => names,
  model: (names) => {
    const all = NAMES.filter((each) => names.includes(each)).map(
      (each) => PULL_REQUESTS[each],
    );
    const open = all.filter((each) => each.state === 'open');
    const shown = (open.length > 0 ? open : all).slice(-1);

    return shown.length === 0
      ? null
      : {
          shown: shown.map((each) => each.number),
          state:
            open.length > 0
              ? 'open'
              : all.some((each) => each.state === 'closed')
                ? 'closed'
                : 'merged',
          from: Math.min(...all.map((each) => each.from)),
          to:
            open.length > 0
              ? null
              : Math.max(...all.map((each) => each.to ?? 0)),
        };
  },
  driver: noting((names, observe) => {
    const together = taskPullRequestsOf(
      names.map((name) => {
        const { number, state, from, to } = PULL_REQUESTS[name];

        return {
          pullRequest: PullRequestUrl.of(
            `https://github.com/acme/api/pull/${number}`,
          ),
          state,
          openedAt: at(from),
          closedAt: to === null ? null : at(to),
          workspaceId: WORKSPACE,
          taskId: TaskId.of('task_1'),
          teamId: TEAM,
          firstReviewAt: null,
        };
      }),
    );

    observe(
      'together',
      together && {
        shown: [Number(together.pullRequest.value.split('/').slice(-1)[0])],
        state: together.state,
        from: together.openedAt.getUTCHours(),
        to: together.closedAt?.getUTCHours() ?? null,
      },
    );
  }),
  check: (_history, observations, expected): Verdict =>
    differs('error', 'no errors', seen(observations, 'error'), null) ??
    differs(
      'together',
      'open while any is, merged when all are',
      seen(observations, 'together'),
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
      law: 'open while any is, merged when all are',
      history: { enumerated: 1 },
      corrupt: saying('together', 'nothing'),
    },
  ],
});
