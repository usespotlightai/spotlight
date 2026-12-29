// Tasks wait for other tasks, and someone says for which.
//
//   b waits for a; a is to wait for b          // → refused, or neither would ever start
//   a is to wait for b twice, and for c, done  // → a waits for b, once
import { HarnessId } from '@shared-kernel/domain/value-objects/harness-id.vo';
import { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import { LineKey } from '@shared-kernel/domain/value-objects/line-key.vo';
import { LineName } from '@shared-kernel/domain/value-objects/line-name.vo';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { StationKey } from '@shared-kernel/domain/value-objects/station-key.vo';
import { StationName } from '@shared-kernel/domain/value-objects/station-name.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles';
import { Task } from '@work/domain/aggregates/task.aggregate';
import { InvalidTaskBlockerError } from '@work/domain/exceptions/invalid-task-blocker.error';
import { TaskBlockingCycleError } from '@work/domain/exceptions/task-blocking-cycle.error';
import { UnknownTaskError } from '@work/domain/exceptions/unknown-task.error';
import { type Blocker, Blocking } from '@work/domain/services/blocking';
import { BlockingGraph } from '@work/domain/services/blocking-graph';
import {
  lineMapOf,
  routesOf,
  stationOf,
} from '@work/domain/value-objects/line-map.fake-spec';
import { TaskRank } from '@work/domain/value-objects/task-rank.vo';
import { TaskTitle } from '@work/domain/value-objects/task-title.vo';

import { noting, saying, seen, sequences } from './histories';

const NAMES = ['a', 'b', 'c', 'd'] as const;

type Name = (typeof NAMES)[number];

// A task that is done, one of another team, and one of another workspace.
const OTHERS = ['done', 'of another team', 'of another workspace'] as const;

type Asked = Name | (typeof OTHERS)[number];

type Link = readonly [Name, Name];

const LINKS: readonly Link[] = NAMES.flatMap((one) =>
  NAMES.filter((other) => other !== one).map((other): Link => [one, other]),
);

// Whether each task can start once those it waits for are done, one after another.
const canAllStart = (links: readonly Link[]): boolean => {
  let left: readonly Name[] = NAMES;

  for (const _ of NAMES) {
    left = left.filter((task) =>
      links.some(([one, other]) => one === task && left.includes(other)),
    );
  }

  return left.length === 0;
};

const subsets = <T,>(items: readonly T[]): (readonly T[])[] =>
  items.reduce<(readonly T[])[]>(
    (all, item) => [...all, ...all.map((each) => [...each, item])],
    [[]],
  );

const GRAPHS = subsets(LINKS).filter(canAllStart);

interface History {
  readonly links: readonly Link[];
  readonly asked: readonly Asked[];
  readonly how: 'the task a' | 'a new task' | 'a proposal';
}

const CHAIN: readonly Link[] = [
  ['b', 'c'],
  ['c', 'd'],
];

const histories: readonly History[] = [
  ...GRAPHS.flatMap((links) =>
    subsets(NAMES).map((asked) => ({
      links,
      asked,
      how: 'the task a' as const,
    })),
  ),
  ...(['the task a', 'a new task', 'a proposal'] as const).flatMap((how) =>
    sequences<Asked>([...NAMES, ...OTHERS], 3).map((asked) => ({
      links: CHAIN,
      asked,
      how,
    })),
  ),
];

const owed = ({ links, asked, how }: History): string => {
  // The first that is wrong says why.
  for (const each of asked) {
    if (each === 'of another workspace') {
      return 'no such task';
    }
    if (how === 'a proposal' && OTHERS.some((other) => other === each)) {
      return 'not that one';
    }
  }
  const open = [...new Set(asked)].filter((each) => each !== 'done');

  if (how === 'the task a') {
    if (open.includes('a')) {
      return 'not that one';
    }
    const added = NAMES.filter((each) => open.includes(each)).map(
      (each): Link => ['a', each],
    );

    // What it waits for now is replaced.
    if (!canAllStart([...links.filter(([one]) => one !== 'a'), ...added])) {
      return 'nobody could start';
    }
  }

  return `waits for ${open.join(', ') || 'none'}`;
};

const lineOf = (id: string, workspace: string, team: string) =>
  lineMapOf({
    id: LineId.of(`line_${id}`),
    workspaceId: WorkspaceId.of(workspace),
    teamId: TeamId.of(team),
    key: LineKey.of('delivery'),
    name: LineName.of('Delivery'),
    stations: [
      stationOf({
        id: StationId.of(`${id}_backlog`),
        key: StationKey.of('backlog'),
        name: StationName.of('Backlog'),
        position: 0,
        kind: 'backlog',
      }),
      stationOf({
        id: StationId.of(`${id}_build`),
        key: StationKey.of('build'),
        name: StationName.of('Build'),
        position: 1,
        harness: HarnessId.of('dev'),
        routes: routesOf({ ends: true }),
      }),
      stationOf({
        id: StationId.of(`${id}_completed`),
        key: StationKey.of('completed'),
        name: StationName.of('Completed'),
        position: 2,
        kind: 'completed',
      }),
    ],
  });

const idOf = (name: Asked): string => `task_${name.replaceAll(' ', '_')}`;

const blockerOf = (name: Asked): Blocker => {
  const line =
    name === 'of another workspace'
      ? lineOf('2', 'ws_2', 'team_3')
      : name === 'of another team'
        ? lineOf('3', 'ws_1', 'team_2')
        : lineOf('1', 'ws_1', 'team_1');
  const task = Task.add({
    line,
    at: line.stations[0]?.id ?? line.completed.id,
    title: TaskTitle.of(`Task ${name}`),
    rank: TaskRank.of('i'),
    createdBy: UserId.of('user_ann'),
    now: new Date('2026-12-01T09:00:00.000Z'),
    newId: () => idOf(name),
  });

  return {
    line,
    task:
      name === 'done'
        ? Task.rehydrate({ ...task, stationId: line.completed.id })
        : task,
  };
};

const BLOCKERS: Readonly<Record<Asked, Blocker>> = {
  a: blockerOf('a'),
  b: blockerOf('b'),
  c: blockerOf('c'),
  d: blockerOf('d'),
  done: blockerOf('done'),
  'of another team': blockerOf('of another team'),
  'of another workspace': blockerOf('of another workspace'),
};

const waitsFor = ({ links, asked, how }: History): readonly TaskId[] => {
  const workspace = WorkspaceId.of('ws_1');
  const blockers = asked.map((each) => BLOCKERS[each]);

  switch (how) {
    case 'the task a':
      return Blocking.forTask(
        BLOCKERS.a.task,
        blockers,
        BlockingGraph.of(
          NAMES.map((name) => ({
            task: TaskId.of(idOf(name)),
            blockedBy: links
              .filter(([one]) => one === name)
              .map(([, other]) => TaskId.of(idOf(other))),
          })),
        ),
      );
    case 'a new task':
      return Blocking.forNewTask(workspace, blockers);
    case 'a proposal':
      return Blocking.forProposal(workspace, TeamId.of('team_1'), blockers);
  }
};

oracleProperty({
  id: 'work-blocker-links',
  law: {
    statement:
      'Tasks never wait for each other in a circle, so each of them can start in the end. A task waits for each other task once, only for those that are not completed, and never for itself or for one of another workspace. A proposed task may only be made to wait for open tasks of its own team, and is refused otherwise.',
    authority:
      "blocking.ts: 'A task cannot wait for itself.', 'Proposals can only depend on open tasks on the same team.' and 'Proposals can only depend on open tasks.', and task-blocking-cycle.error.ts.",
    limits:
      'Four tasks in every graph without a circle, and one more link set at once by one person. Two who link tasks at the same moment are not here. What happens when a wait ends is in work-blocked-tasks.',
  },
  owns: [
    'src/contexts/work/domain/services/blocking.ts#Blocking',
    'src/contexts/work/domain/services/blocking-graph.ts#BlockingGraph',
  ],
  histories,
  label: ({ links, asked, how }) =>
    `${links.map(([one, other]) => `${one} waits for ${other}`).join(', ') || 'nobody waits'}; ${how} is to wait for ${asked.join(', ') || 'none'}`,
  model: owed,
  driver: noting((history: History, observe) => {
    try {
      const names = waitsFor(history).map(({ value }) =>
        value.replace('task_', '').replaceAll('_', ' '),
      );

      observe('outcome', `waits for ${names.join(', ') || 'none'}`);
    } catch (error) {
      if (error instanceof TaskBlockingCycleError) {
        observe('outcome', 'nobody could start');
      } else if (error instanceof InvalidTaskBlockerError) {
        observe('outcome', 'not that one');
      } else if (error instanceof UnknownTaskError) {
        observe('outcome', 'no such task');
      } else {
        throw error;
      }
    }
  }),
  check: (_history, observations, expected): Verdict =>
    differs('error', 'no errors', seen(observations, 'error'), null) ??
    differs(
      'outcome',
      'each task can start in the end',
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
      law: 'each task can start in the end',
      history: { enumerated: 0 },
      corrupt: saying('outcome', null),
    },
  ],
});
