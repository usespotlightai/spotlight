// What a task knows of its pull requests, whatever order it hears of them in. Each close and reopening comes in its own
// event, and any of them can come late or twice. The GitHub context says which came after which.
//
//   closed at 10, reopened at 11            // → open
//   reopened at 11, then closed at 10 late  // → open too
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { present } from '@shared-kernel/domain/present.fake-spec';
import { HarnessId } from '@shared-kernel/domain/value-objects/harness-id.vo';
import { PullRequestUrl } from '@shared-kernel/domain/value-objects/pull-request-url.vo';
import { Repository } from '@shared-kernel/domain/value-objects/repository.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles';
import { TrackTaskPullRequests } from '@work/application/events/handlers/track-task-pull-requests.handler';
import { Task } from '@work/domain/aggregates/task.aggregate';
import type { TaskRepository } from '@work/domain/repositories/task.repository';
import {
  deliveryLineOf,
  repositoryOf,
} from '@work/domain/value-objects/line-map.fake-spec';
import { OwnedPullRequest } from '@work/domain/value-objects/owned-pull-request.vo';
import { TaskRank } from '@work/domain/value-objects/task-rank.vo';
import { TaskTitle } from '@work/domain/value-objects/task-title.vo';

import { noting, saying, seen, sequences } from './histories';

const at = (hour: number): Date => new Date(Date.UTC(2026, 10, 11, hour));
const WORKSPACE = WorkspaceId.of('ws_1');
const API = PullRequestUrl.of('https://github.com/acme/api/pull/7');
const DOCS = PullRequestUrl.of('https://github.com/acme/docs/pull/3');

let ids = 0;
const newId = (): string => {
  ids += 1;

  return `id_${ids}`;
};

const LINE = deliveryLineOf({
  harness: HarnessId.of('dev'),
  workspaceId: WORKSPACE,
  teamId: TeamId.of('team_1'),
  newId,
  repositories: [repositoryOf(Repository.of('acme/api'))],
});

// What GitHub did to the task's two pull requests, both opened at 8.
const EVENTS = {
  'api closed at 10': { url: API, hour: 10, merged: false },
  'api reopened at 11': { url: API, hour: 11, merged: null },
  'api closed again at 12': { url: API, hour: 12, merged: false },
  'api merged at 13': { url: API, hour: 13, merged: true },
  'docs closed at 12': { url: DOCS, hour: 12, merged: false },
  'docs reopened at 12, in the same second': {
    url: DOCS,
    hour: 12,
    merged: null,
  },
  'docs closed again at 12, in the same second': {
    url: DOCS,
    hour: 12,
    merged: false,
  },
} as const;

type Event = keyof typeof EVENTS;

const NAMES = [
  'api closed at 10',
  'api reopened at 11',
  'api closed again at 12',
  'api merged at 13',
  'docs closed at 12',
  'docs reopened at 12, in the same second',
  'docs closed again at 12, in the same second',
] as const satisfies readonly Event[];

// Its place in GitHub's order: the times of two of them can be the same, and their places never are.
const placeOf = (event: Event): Date =>
  new Date(at(EVENTS[event].hour).getTime() + NAMES.indexOf(event));

const stateIn = (events: readonly Event[], url: PullRequestUrl) => {
  const last = NAMES.filter(
    (each) => EVENTS[each].url === url && events.includes(each),
  ).pop();
  const { merged, hour } = last ? EVENTS[last] : { merged: null, hour: null };

  return merged === null
    ? { closedAt: null, merged: false }
    : { closedAt: hour, merged };
};

oracleProperty({
  id: 'work-task-pull-requests',
  law: {
    statement:
      'A pull request of a task is as the last close, merge or reopening left it, in the order the GitHub context gives them, whatever order the task hears of them in, and however often.',
    authority:
      "context-map.ts: the GitHub context owns a pull request's state, and no other context derives it again. pull-request-closed.integration-event.ts, at stateAt: 'each is later than the one before, however late it arrives'. track-task-pull-requests.handler.spec.ts: 'records the close on the task that owns the pull request, at the time GitHub closed it, and whether it merged', and 'records a reopen on the task that owns the pull request'.",
    limits:
      'How the GitHub context orders them: pull-request-order.oracle.test.mts.',
  },
  owns: [
    'src/contexts/work/domain/value-objects/owned-pull-request.vo.ts#OwnedPullRequest.closed',
    'src/contexts/work/domain/value-objects/owned-pull-request.vo.ts#OwnedPullRequest.reopened',
    'src/contexts/work/domain/aggregates/task.aggregate.ts#Task.pullRequestClosed',
    'src/contexts/work/domain/aggregates/task.aggregate.ts#Task.pullRequestReopened',
    'src/contexts/work/application/events/handlers/track-task-pull-requests.handler.ts#TrackTaskPullRequests.closed',
    'src/contexts/work/application/events/handlers/track-task-pull-requests.handler.ts#TrackTaskPullRequests.reopened',
  ],
  histories: sequences(NAMES, 5),
  label: (events) => events.join('; ') || 'nothing',
  resolve: (events) => events,
  model: (events) => ({
    api: stateIn(events, API),
    docs: stateIn(events, DOCS),
  }),
  driver: noting(async (events, observe) => {
    let task = Task.rehydrate({
      ...Task.add({
        line: LINE,
        at: present(LINE.entry).id,
        title: TaskTitle.of('Retry uploads'),
        rank: TaskRank.of('i'),
        now: at(7),
        newId,
      }),
      ownedPullRequests: [API, DOCS].map((each) =>
        OwnedPullRequest.of(each, at(8)),
      ),
    });
    const tracking = new TrackTaskPullRequests(
      partial<TaskRepository>({
        owningPullRequest: async () => task,
        save: async (saved: Task) => {
          task = saved;
        },
      }),
      { findByStation: async () => LINE },
      { placementsAt: async () => [] },
      { runIdFor: async () => RunId.of('run_9') },
      { inTransaction: (work) => work() },
      { now: () => at(20), sleep: async () => undefined },
    );

    for (const event of events) {
      const { url, hour, merged } = EVENTS[event];

      await (merged === null
        ? tracking.reopened(WORKSPACE, url, placeOf(event))
        : tracking.closed(WORKSPACE, url, at(hour), merged, placeOf(event)));
    }

    const stateOf = (url: PullRequestUrl) => {
      const owned = task.ownedPullRequests.find((each) => each.url.equals(url));

      return {
        closedAt: owned?.closedAt?.getUTCHours() ?? null,
        merged: owned?.merged,
      };
    };

    observe('pull requests', { api: stateOf(API), docs: stateOf(DOCS) });
  }),
  check: (_history, observations, expected): Verdict =>
    differs('error', 'no errors', seen(observations, 'error'), null) ??
    differs(
      'pull requests',
      'as the last thing GitHub did left them',
      seen(observations, 'pull requests'),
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
      law: 'as the last thing GitHub did left them',
      history: { enumerated: 1 },
      corrupt: saying('pull requests', 'nothing'),
    },
  ],
});
