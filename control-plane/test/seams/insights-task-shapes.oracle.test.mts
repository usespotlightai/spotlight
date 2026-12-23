// Which change stack types a task's pull requests, whatever order the stacks are heard of in.
//
//   api drawn at 10, api drawn at 9 arrives late  // → the one of 10
//   api drawn at 10, drafted again at 12          // → the later draft
import {
  type RepositoryShape,
  TaskChangeShape,
} from '@insights/domain/aggregates/task-change-shape.aggregate';
import { PullRequestUrl } from '@shared-kernel/domain/value-objects/pull-request-url.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles';

import { noting, saying, seen, sequences } from './histories';

const at = (hour: number): Date => new Date(Date.UTC(2026, 8, 30, hour));

const STACKS = {
  'api at 9, heard at 13': { repository: 'api', started: 9, shaped: 13 },
  'api at 10': { repository: 'api', started: 10, shaped: 10 },
  'API at 10, again at 12': { repository: 'API', started: 10, shaped: 12 },
  'web at 8': { repository: 'web', started: 8, shaped: 8 },
  'no repository at 11': { repository: null, started: 11, shaped: 11 },
} as const;

const NAMES = [
  'api at 9, heard at 13',
  'api at 10',
  'API at 10, again at 12',
  'web at 8',
  'no repository at 11',
] as const;

type Name = (typeof NAMES)[number];

const API = ['api at 9, heard at 13', 'api at 10', 'API at 10, again at 12'];

const shapeOf = (name: Name): RepositoryShape => ({
  repository: STACKS[name].repository,
  stackStartedAt: at(STACKS[name].started),
  at: at(STACKS[name].shaped),
  changeTitles: [name],
  changeIntents: ['feature'],
});

// News is a stack of a repository not heard of yet, or a later one of a repository that was.
const isNews = (name: Name, before: readonly Name[]): boolean =>
  API.includes(name)
    ? API.slice(API.indexOf(name)).every(
        (each) => !before.some((heard) => heard === each),
      )
    : !before.includes(name);

const SHAPED = {
  taskId: TaskId.of('task_1'),
  workspaceId: WorkspaceId.of('ws_1'),
  teamId: TeamId.of('team_1'),
};

oracleProperty({
  id: 'insights-task-shapes',
  law: {
    statement:
      'A pull request is typed from the stack of its repository that started last, and of that stack from its latest draft, whatever order they arrive in. A repository without a stack takes the stack that names none. It announces each stack that changes what it keeps, and no other.',
    authority:
      "task-change-shape.aggregate.spec.ts: 'keeps the latest stack’s cohorts, however late an earlier stack arrives', 'keeps a redraft of the same stack', 'types each pull request from the stack of its own repository', 'names a repository the way GitHub does, whatever its case', and 'types any pull request from a stack that names no repository'. For what it announces: insights.projections.ts, which works out the facts of a task again only when told so.",
    limits: 'Not two drafts of one stack at the same moment.',
  },
  owns: [
    'src/contexts/insights/domain/aggregates/task-change-shape.aggregate.ts#TaskChangeShape.withShape',
    'src/contexts/insights/domain/aggregates/task-change-shape.aggregate.ts#TaskChangeShape.shapeOf',
    'src/contexts/insights/domain/aggregates/task-change-shape.aggregate.ts#breaksTie',
    'src/contexts/insights/domain/services/repository-stacks.ts#withLatestStack',
  ],
  histories: sequences(NAMES, 4).filter((names) => names.length > 0),
  label: (names) => names.join('; '),
  resolve: (names) => names,
  model: (names) => {
    const none = names.includes('no repository at 11')
      ? 'no repository at 11'
      : null;

    return {
      api:
        [...API]
          .reverse()
          .find((each) => names.some((name) => name === each)) ?? none,
      web: names.includes('web at 8') ? 'web at 8' : none,
      elsewhere: none,
      told: names.filter((name, index) => isNews(name, names.slice(0, index)))
        .length,
    };
  },
  driver: noting((names, observe) => {
    const shaped = names.reduce<TaskChangeShape | null>(
      (kept, name) =>
        kept?.withShape(shapeOf(name)) ??
        TaskChangeShape.create({ ...SHAPED, shape: shapeOf(name) }),
      null,
    );
    const typed = (repository: string) =>
      shaped?.shapeOf(
        PullRequestUrl.of(`https://github.com/acme/${repository}/pull/7`),
      )?.changeTitles[0] ?? null;

    observe('typed', {
      api: typed('api'),
      web: typed('web'),
      // A pull request whose address names no repository.
      elsewhere:
        shaped?.shapeOf(PullRequestUrl.of('https://example.com/7'))
          ?.changeTitles[0] ?? null,
      told: shaped?.pullEvents().length ?? 0,
    });
  }),
  check: (_names, observations, expected): Verdict =>
    differs('error', 'no errors', seen(observations, 'error'), null) ??
    differs(
      'typed',
      'from the latest stack of its repository',
      seen(observations, 'typed'),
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
      name: 'the stack is lost',
      law: 'from the latest stack of its repository',
      history: { enumerated: 1 },
      corrupt: saying('typed', null),
    },
  ],
});
