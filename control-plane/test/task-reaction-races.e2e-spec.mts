import { randomUUID } from 'node:crypto';
import { setTimeout as waited } from 'node:timers/promises';

import { DrizzleContext } from '@platform/persistence/drizzle/drizzle.context';
import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import type { DomainEvent } from '@shared-kernel/domain/events/domain-event';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { HarnessId } from '@shared-kernel/domain/value-objects/harness-id.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { RunnerId } from '@shared-kernel/domain/value-objects/runner-id.vo';
import { StationKey } from '@shared-kernel/domain/value-objects/station-key.vo';
import type { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { Tool } from '@shared-kernel/domain/value-objects/tool.vo';
import type { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import { oracleProperty } from '@tanstack/oracles';
import type { Happened } from '@work/application/contracts/happenings.contract';
import type { AttachmentStorePort } from '@work/application/ports/attachment-store.port';
import type { LineMapsPort } from '@work/application/ports/line-maps.port';
import { processedEventsInMemory } from '@work/application/ports/processed-events.fake-spec';
import { pullRequestChecks } from '@work/application/ports/pull-request-checks.fake-spec';
import type { TaskPlacementsPort } from '@work/application/ports/task-placements.port';
import type { ChannelChats } from '@work/application/services/channel-chats.service';
import type { TaskDispatching } from '@work/application/services/dispatch-task.service';
import { handedToRun } from '@work/application/services/handed-to-run';
import { LineAgents } from '@work/application/services/line-agents.service';
import { ReactToHappenings } from '@work/application/services/react-to-happenings.service';
import { RunRouting } from '@work/application/services/run-routing.service';
import { Task } from '@work/domain/aggregates/task.aggregate';
import { TaskRunAssigned } from '@work/domain/events/task-run-assigned.event';
import { TaskRunDetached } from '@work/domain/events/task-run-detached.event';
import { TaskRunEnded } from '@work/domain/events/task-run-ended.event';
import { InvalidTaskTransitionError } from '@work/domain/exceptions/invalid-task-transition.error';
import { MoveDeniedError } from '@work/domain/exceptions/move-denied.error';
import { StaleTaskRevisionError } from '@work/domain/exceptions/stale-task-revision.error';
import { TaskVersionConflictError } from '@work/domain/exceptions/task-version-conflict.error';
import { ApprovalNeeded } from '@work/domain/value-objects/approval-needed.vo';
import { ApprovalSubject } from '@work/domain/value-objects/approval-subject.vo';
import { AwaitedTurn } from '@work/domain/value-objects/awaited-turn.vo';
import { HarnessSession } from '@work/domain/value-objects/harness-session.vo';
import { deliveryLineOf } from '@work/domain/value-objects/line-map.fake-spec';
import type { LineMap } from '@work/domain/value-objects/line-map.vo';
import { ResolvedHandover } from '@work/domain/value-objects/resolved-handover.vo';
import type { Station } from '@work/domain/value-objects/station.vo';
import { TaskNoteBody } from '@work/domain/value-objects/task-note-body.vo';
import { TaskRank } from '@work/domain/value-objects/task-rank.vo';
import { TaskTitle } from '@work/domain/value-objects/task-title.vo';
import { everybodyActs } from '@work/domain/value-objects/team-actors.fake-spec';
import { TeamMembers } from '@work/domain/value-objects/team-members.vo';
import { TeamStanding } from '@work/domain/value-objects/team-standing.vo';
import { ToolCall } from '@work/domain/value-objects/tool-call.vo';
import { ToolInputs } from '@work/domain/value-objects/tool-inputs.vo';
import { Voice } from '@work/domain/value-objects/voice.vo';
import { DrizzlePullRequestReviewLocks } from '@work/infrastructure/persistence/drizzle/pull-request-review-locks';
import { DrizzleTaskRepository } from '@work/infrastructure/persistence/drizzle/repositories/task.repository';
import fc from 'fast-check';
import { afterAll, beforeAll, expect, it } from 'vitest';

import { openDatabase, type TestDatabase } from './support/database';
import { judgedBy, racedPremises } from './support/laws.mjs';
import * as schema from './support/schema';
import { insertStations } from './support/stations';
import { createTeam } from './support/team';

const NOW = new Date('2026-11-20T09:00:00.000Z');
const RANK = TaskRank.of('i');

const HAPPENINGS = {
  'changes-requested': 'github.pull_request.changes-requested',
  commented: 'github.pull_request.commented',
  merged: 'github.pull_request.merged',
  'checks-failed': 'github.checks.failed',
} as const;

type Which = keyof typeof HAPPENINGS;

type Waiting = 'working' | 'question' | 'approval';
type Ending = 'review' | 'pass';

type Action =
  | { readonly kind: 'happening'; readonly which: Which }
  | { readonly kind: 'move'; readonly to: 'backlog' | 'completed' }
  | { readonly kind: 'run-ends'; readonly ending: Ending };

// A write starts so many milliseconds after the others, or once all of those have landed.
type Starts = number | 'last';

interface Timed {
  readonly write: Action;
  readonly starts: Starts;
}

const starts: fc.Arbitrary<Starts> = fc.oneof(
  { weight: 3, arbitrary: fc.constant(0) },
  { weight: 3, arbitrary: fc.integer({ min: 1, max: 40 }) },
  { weight: 1, arbitrary: fc.constant('last' as const) },
);

const action: fc.Arbitrary<Action> = fc.oneof(
  {
    weight: 3,
    arbitrary: fc.record({
      kind: fc.constant('happening' as const),
      which: fc.constantFrom<Which>(
        'changes-requested',
        'commented',
        'merged',
        'checks-failed',
      ),
    }),
  },
  {
    weight: 1,
    arbitrary: fc.record({
      kind: fc.constant('move' as const),
      to: fc.constantFrom('backlog' as const, 'completed' as const),
    }),
  },
  {
    weight: 3,
    arbitrary: fc.record({
      kind: fc.constant('run-ends' as const),
      ending: fc.constantFrom<Ending>('review', 'pass'),
    }),
  },
);

const actions = fc.array(fc.record<Timed>({ write: action, starts }), {
  minLength: 2,
  maxLength: 5,
});
const waiting = fc.constantFrom<Waiting>('working', 'question', 'approval');

let database: TestDatabase;
let context: DrizzleContext;
let tasks: DrizzleTaskRepository;
let line: LineMap;
let owner: UserId;
const committed: DomainEvent[] = [];

const clock: ClockPort = { now: () => NOW, sleep: async () => {} };

const dispatch: TaskDispatching = {
  runIdFor: async () => RunId.of(randomUUID()),
};

const placements: TaskPlacementsPort = {
  placementsAt: async () => [],
};

const unused = async (): Promise<never> => {
  throw new Error('a happening without files touches no attachment');
};

const files: AttachmentStorePort = {
  grant: unused,
  uploadedByAnother: unused,
  received: unused,
  stored: unused,
  taken: unused,
  save: unused,
  copy: unused,
  link: unused,
  linkPending: unused,
  open: unused,
};

const lines: LineMapsPort = {
  find: async () => line,
  findByStation: async () => line,
  ofTeam: async () => [line],
  ofWorkspace: async () => [line],
  candidate: unused,
};

const silent = {
  debug: () => {},
  info: () => {},
  warn: () => {},
  error: () => {},
};

const reactions = (): ReactToHappenings =>
  new ReactToHappenings(
    tasks,
    placements,
    lines,
    dispatch,
    context,
    clock,
    { generate: () => randomUUID() },
    { byEmail: async () => null },
    files,
    processedEventsInMemory(),
    silent,
    partial<ChannelChats>({
      addresseesOf: async () => [null],
      reached: async () => [],
      answer: async () => {},
    }),
    { of: async () => [] },
    {
      membersOf: async () => TeamMembers.of([owner]),
      viewerOn: async (_teamId, person) => ({
        person,
        team: TeamStanding.outside(),
        actors: everybodyActs,
      }),
    },
    new DrizzlePullRequestReviewLocks(context),
    { comment: async () => {} },
    { tagged: async () => null },
    new LineAgents({ ofTeam: async () => [] }),
  );

const stationAt = (key: string): Station => {
  const station = line.stationKeyed(StationKey.of(key));

  if (!station) {
    throw new Error(`the delivery line has no ${key} station`);
  }

  return station;
};

beforeAll(async () => {
  database = await openDatabase('task_reaction_races');
  context = new DrizzleContext(database.db);
  tasks = new DrizzleTaskRepository(context, {
    dispatch: async (events) =>
      context.afterCommit(() => committed.push(...events)),
  });

  const team = await createTeam(
    database.db,
    tasks,
    `races-${randomUUID().slice(0, 8)}`,
  );
  owner = team.owner;
  line = deliveryLineOf({
    workspaceId: team.workspaceId,
    teamId: team.teamId,
    harness: HarnessId.of('dev'),
    newId: () => randomUUID(),
  });

  await database.db.insert(schema.line).values({
    id: line.id.value,
    workspaceId: team.workspaceId.value,
    teamId: team.teamId.value,
    key: line.key.value,
    name: line.name.value,
  });
  await insertStations(
    database.db,
    line.stations.map((each) => ({
      id: each.id.value,
      workspaceId: team.workspaceId.value,
      lineId: line.id.value,
      key: each.key.value,
      name: each.name.value,
      position: each.position,
      kind: each.kind,
    })),
  );
}, 60_000);

afterAll(async () => {
  await database.close();
});

const asking = (task: Task, run: RunId, how: Waiting): Task => {
  const note = {
    line,
    body: TaskNoteBody.of('Which queue should I drain?'),
    at: NOW,
    voice: Voice.station(run),
  };

  switch (how) {
    case 'working':
      return task;
    case 'question':
      return task.awaitTurn({
        turn: AwaitedTurn.of(run, 1),
        note,
        session: HarnessSession.of('session_1'),
        runner: RunnerId.of('runner_1'),
        runAsked: true,
      });
    case 'approval':
      return task.clearFor(
        ApprovalSubject.toolCall(
          ToolCall.of(Tool.of('linear.comment'), ToolInputs.of({ body: 'x' })),
        ),
        ApprovalNeeded.of('linear.comment', 'It posts publicly.'),
        note,
        run,
        null,
      ).task;
  }
};

interface Working {
  readonly task: Task;
  readonly run: RunId;
}

// Each has a title of its own, as a branch has only eight characters of the task's id and two tasks could share them.
let tasksMade = 0;

const working = async (how: Waiting): Promise<Working> => {
  tasksMade += 1;

  const opened = Task.add({
    line,
    at: stationAt('implementation').id,
    title: TaskTitle.of(`Retry uploads ${tasksMade}`),
    rank: RANK,
    createdBy: owner,
    now: NOW,
    newId: () => randomUUID(),
  });
  const run = RunId.of(randomUUID());

  await tasks.add(asking(opened.assignRun(run, line), run, how));

  const task = await tasks.find(opened.id);

  if (!task) {
    throw new Error('the task that was just added could not be read back');
  }

  return { task, run };
};

const accountOf = (which: Which): string => `The pull request was ${which}.`;

const happened = (task: Task, which: Which): Happened => ({
  happening: HAPPENINGS[which],
  summary: accountOf(which),
  answers: which === 'changes-requested' || which === 'commented',
  state: 'raised',
  correlationKeys: { branch: task.branch.value, marks: [] },
  message: null,
  ourOwn: false,
  opens: null,
});

const found = async (id: TaskId): Promise<Task> => {
  const task = await tasks.find(id);

  if (!task) {
    throw new Error(`task ${id.value} is gone`);
  }

  return task;
};

const handoverOf = (ending: Ending) => {
  const body = TaskNoteBody.of('Uploads retry now.');

  return ending === 'pass'
    ? ResolvedHandover.pass(stationAt('code-review').id, body)
    : ResolvedHandover.review(body);
};

type Done = 'reacted' | 'saved' | 'nothing';

const performed = async (
  seen: Working,
  each: Action,
  wrote: () => void,
): Promise<Done> => {
  switch (each.kind) {
    case 'happening': {
      const answer = await reactions().react(
        line.workspaceId,
        line.teamId,
        [happened(seen.task, each.which)],
        null,
      );

      if (answer.kind !== 'reacted') {
        throw new Error(answer.reason);
      }

      return 'reacted';
    }
    case 'move':
      return context.inTransaction<Done>(async () => {
        const task = (await found(seen.task.id)).assertRevision(
          seen.task.revision,
        );
        const to = stationAt(each.to);
        const placed = task.placeAt(
          line,
          to.id,
          RANK,
          {
            line,
            body: TaskNoteBody.movedTo(to.name),
            at: NOW,
            voice: Voice.station(),
          },
          { mover: owner },
        );

        await tasks.save(await handedToRun(dispatch, placed.task, line));
        context.afterCommit(wrote);

        return 'saved';
      });
    case 'run-ends':
      return context.inTransaction<Done>(async () => {
        const task = await found(seen.task.id);

        if (!task.hasCurrentRun(seen.run)) {
          return 'nothing';
        }

        await tasks.save(
          await new RunRouting(
            placements,
            dispatch,
            clock,
            pullRequestChecks(),
          ).routed(handoverOf(each.ending), task, line, seen.run),
        );
        context.afterCommit(wrote);

        return 'saved';
      });
  }
};

const EXPECTED_REFUSALS = [
  TaskVersionConflictError,
  StaleTaskRevisionError,
  MoveDeniedError,
  InvalidTaskTransitionError,
];

interface Race {
  readonly before: Working;
  readonly after: Task;
  readonly actions: readonly Action[];
  readonly settled: readonly PromiseSettledResult<Done>[];
  // The actions that wrote the task, in the order in which they landed.
  readonly landed: readonly Action[];
  readonly events: readonly DomainEvent[];
  readonly ranOut: boolean;
}

interface History {
  readonly how: Waiting;
  readonly all: readonly Timed[];
}

const raced = async ({ how, all }: History): Promise<Race> => {
  const before = await working(how);
  let ranOut = false;

  committed.length = 0;

  const landed: Action[] = [];
  const written = async ({ write: one, starts: at }: Timed): Promise<Done> => {
    if (at !== 'last') {
      await waited(at);
    }

    const done = await performed(before, one, () => {
      ranOut ||= one.kind === 'run-ends';
    });

    if (done !== 'nothing') {
      landed.push(one);
    }

    return done;
  };
  const racing = new Map(
    all.flatMap((one, at) =>
      one.starts === 'last' ? [] : [[at, written(one)] as const],
    ),
  );
  await Promise.allSettled(racing.values());

  const settled = await Promise.allSettled(
    all.map((one, at) => racing.get(at) ?? written(one)),
  );

  return {
    before,
    after: await found(before.task.id),
    actions: all.map(({ write }) => write),
    settled,
    landed,
    events: [...committed],
    ranOut,
  };
};

const runsIn = (
  events: readonly DomainEvent[],
  type: typeof TaskRunAssigned | typeof TaskRunDetached | typeof TaskRunEnded,
  task: TaskId,
): readonly string[] =>
  events.flatMap((event) =>
    event instanceof type && event.taskId.equals(task)
      ? [event.runId.value]
      : [],
  );

const MERGED = {
  name: 'its pull request merges as its run ends',
  history: {
    how: 'working',
    all: [
      { write: { kind: 'happening', which: 'merged' }, starts: 0 },
      { write: { kind: 'run-ends', ending: 'review' }, starts: 0 },
    ],
  },
} as const;

const MERGED_LATER = {
  name: 'its pull request merges after its run ended',
  history: {
    how: 'working',
    all: [
      { write: { kind: 'run-ends', ending: 'review' }, starts: 0 },
      { write: { kind: 'happening', which: 'merged' }, starts: 'last' },
    ],
  },
} as const;

const COMMENTED_AFTER_A_MOVE = {
  name: 'somebody comments after a person moved it',
  history: {
    how: 'question',
    all: [
      { write: { kind: 'move', to: 'backlog' }, starts: 0 },
      { write: { kind: 'happening', which: 'commented' }, starts: 'last' },
    ],
  },
} as const;

const PREMISES = racedPremises<Race>({
  'another write landed before a happening': ({ landed }) =>
    landed.some(
      (each, at) =>
        each.kind === 'happening' &&
        landed.slice(0, at).some((before) => before.kind !== 'happening'),
    ),
  'another write was turned away': ({ settled }) =>
    settled.some((each) => each.status === 'rejected'),
});

oracleProperty({
  id: 'task-reaction-races',
  law: {
    statement:
      'When happenings, moves by a person and the end of a run reach one task at the same moment, or one shortly after the other, every happening lands, and it is told in a note while the task is not finished. Another write is turned away only because the task changed, and the task stays readable. It has one live run at most, the one that it holds. A merge finishes it.',
    authority:
      "The race tests this replaces (#754): 'lands every happening, whatever else writes the task at the same time', 'turns away a racing write only as stale, and leaves a task that loads', 'leaves exactly one live run, the one the task holds', 'finishes the task when a merge races other writes'.",
    limits:
      'One task with one run, two to five writes. Postgres decides who comes first, so a history covers one order per run.',
  },
  owns: [
    'src/contexts/work/application/services/react-to-happenings.service.ts#ReactToHappenings.react',
    'src/contexts/work/application/services/run-routing.service.ts#RunRouting.routed',
  ],
  histories: {
    arbitrary: fc.record<History>({ how: waiting, all: actions }),
    // The four tests before it had 240 together, all of writes that start at once. About as many here do too.
    runs: 400,
    fixedSeeds: [],
    fixed: [MERGED, MERGED_LATER, COMMENTED_AFTER_A_MOVE],
  },
  ...judgedBy<History, Race>(PREMISES.counted(raced), [
    {
      law: 'every happening lands, whatever else writes the task',
      holds: ({ actions: each, settled }) =>
        settled.every(
          (result, at) =>
            each[at]?.kind !== 'happening' || result.status === 'fulfilled',
        ),
      broken: {
        history: { fixed: MERGED.name },
        shows: (outcome) => ({
          ...outcome,
          settled: outcome.settled.map(() => ({
            status: 'rejected',
            reason: new TaskVersionConflictError('task_1'),
          })),
        }),
      },
    },
    {
      law: 'a happening is told in a note while the task is not finished',
      holds: ({ actions: each, after }) => {
        const came = (which: Which): number =>
          each.filter((one) => one.kind === 'happening' && one.which === which)
            .length;
        const told = (which: Which): number =>
          after.notes.filter((note) =>
            note.body.value.includes(accountOf(which)),
          ).length;
        const finishing =
          came('merged') > 0 ||
          each.some((one) => one.kind === 'move' && one.to === 'completed');
        const passed = each.some(
          (one) => one.kind === 'run-ends' && one.ending === 'pass',
        );
        const reviewed = came('commented') + came('changes-requested') > 0;

        return (
          finishing ||
          (told('checks-failed') === came('checks-failed') &&
            // A review without words takes the task to its review. Where it is there already, it says nothing new.
            (!reviewed ||
              passed ||
              told('commented') + told('changes-requested') > 0))
        );
      },
      broken: {
        history: { fixed: COMMENTED_AFTER_A_MOVE.name },
        shows: (outcome) => ({
          ...outcome,
          after: partial<Task>({ notes: outcome.before.task.notes }),
        }),
      },
    },
    {
      law: 'a racing write is turned away only as stale',
      holds: ({ settled }) =>
        settled.every(
          (result) =>
            result.status === 'fulfilled' ||
            EXPECTED_REFUSALS.some((type) => result.reason instanceof type),
        ),
      broken: {
        history: { fixed: MERGED.name },
        shows: (outcome) => ({
          ...outcome,
          settled: [
            {
              status: 'rejected',
              reason: new Error('the task cannot be read'),
            },
          ],
        }),
      },
    },
    {
      law: 'the notes of the task are numbered one after the other',
      holds: ({ after }) =>
        after.notes.every((note, at) => note.position.value === at),
      broken: {
        history: { fixed: MERGED.name },
        shows: (outcome) => ({
          ...outcome,
          after: partial<Task>({
            notes: [...outcome.after.notes, ...outcome.after.notes],
          }),
        }),
      },
    },
    {
      law: 'the task has one live run at most, the one it holds',
      holds: ({ before, after, events, ranOut }) => {
        const id = before.task.id;
        const assigned = runsIn(events, TaskRunAssigned, id);
        const letGo = [
          ...runsIn(events, TaskRunDetached, id),
          ...runsIn(events, TaskRunEnded, id),
        ];
        const live = [before.run.value, ...assigned].filter(
          (run) =>
            !letGo.includes(run) && !(ranOut && run === before.run.value),
        );

        return (
          new Set(letGo).size === letGo.length &&
          live.length === (after.currentRunId ? 1 : 0) &&
          (after.currentRunId === null || live[0] === after.currentRunId.value)
        );
      },
      broken: {
        history: { fixed: MERGED.name },
        shows: (outcome) => ({ ...outcome, events: [], ranOut: false }),
      },
    },
    {
      law: 'a merge finishes the task',
      holds: ({ actions: each, after }) =>
        !each.some(
          (one) => one.kind === 'happening' && one.which === 'merged',
        ) ||
        (after.stationId.equals(line.completed.id) &&
          after.finished &&
          after.currentRunId === null),
      broken: {
        history: { fixed: MERGED.name },
        shows: (outcome) => ({ ...outcome, after: outcome.before.task }),
      },
    },
  ]),
});

it('comes to each premise of its laws', () => {
  expect(PREMISES.neverMet()).toEqual([]);
});
