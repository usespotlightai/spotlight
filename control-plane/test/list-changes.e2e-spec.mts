import { randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';

import type { INestApplication } from '@nestjs/common';
import type { DrizzleDatabase } from '@platform/persistence/drizzle/drizzle.client';
import { DRIZZLE } from '@platform/persistence/drizzle/drizzle.constants';
import { RUNS, type RunsPort } from '@runs/application/ports/runs.port';
import { Run } from '@runs/domain/aggregates/run.aggregate';
import { orderedFor } from '@runs/domain/aggregates/run.fake-spec';
import { RunSpec } from '@runs/domain/value-objects/run-spec.vo';
import { DrizzleRunRepository } from '@runs/infrastructure/persistence/drizzle/repositories/run.repository';
import { itemAt } from '@shared-kernel/domain/item-at';
import { HarnessId } from '@shared-kernel/domain/value-objects/harness-id.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { oracleProperty } from '@tanstack/oracles';
import { Dispatch } from '@work/domain/aggregates/dispatch.aggregate';
import { Notice } from '@work/domain/aggregates/notice.aggregate';
import { runOrderOf } from '@work/domain/value-objects/dispatch-order.fake-spec';
import { NoticeId } from '@work/domain/value-objects/notice-id.vo';
import { NoticeLink } from '@work/domain/value-objects/notice-link.vo';
import { NoticeSubject } from '@work/domain/value-objects/notice-subject.vo';
import { NoticeWording } from '@work/domain/value-objects/notice-wording.vo';
import { TaskRevision } from '@work/domain/value-objects/task-revision.vo';
import { DrizzleDispatchRepository } from '@work/infrastructure/persistence/drizzle/repositories/dispatch.repository';
import { DrizzleNoticeRepository } from '@work/infrastructure/persistence/drizzle/repositories/notice.repository';
import { DrizzleTaskRepository } from '@work/infrastructure/persistence/drizzle/repositories/task.repository';
import type { TaskResponseDto } from '@work/presentation/http/dto/task.response.dto';
import fc from 'fast-check';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { agentOn } from './support/agent';
import { agentStationOn } from './support/agent-station';
import { openApp, served, TEST_USER_HEADER } from './support/app';
import { bodyOf } from './support/body';
import { insertRuns } from './support/ended-runs';
import { eventually } from './support/eventually';
import { lastOnceEqual } from './support/last-once-equal';
import { judgedBy, type Premises } from './support/laws.mjs';
import { aDispatch, requestedByTask } from './support/runs';
import * as schema from './support/schema';
import { and, eq, isNull } from './support/sql';
import { createTeam } from './support/team';

interface Identified {
  readonly id: string;
}

interface RunSummary extends Identified {
  readonly startedAt: string;
}

interface ChatSummary extends Identified {
  readonly updatedAt: string;
}

interface Changes<T> {
  readonly whole: boolean;
  readonly items: readonly T[];
  readonly removed: readonly string[];
  readonly next: string | null;
  readonly position: string;
}

interface Held<T> {
  readonly byId: ReadonlyMap<string, T>;
  readonly position: string;
}

interface InboxItem {
  readonly subject: string;
  readonly at: string;
  readonly entry: Identified;
}

let app: INestApplication;
let db: DrizzleDatabase;
let team: Awaited<ReturnType<typeof createTeam>>;
let agentId: string;
let build: string;

const owner = () => team.owner.value;
const teamPath = () => `/api/teams/${team.teamId.value}`;
const inboxPath = () => `/api/workspaces/${team.slug}/inbox`;
const linePath = () => `${teamPath()}/lines/${team.line.id.value}`;

const read = async <T,>(path: string, query: object = {}): Promise<T> =>
  bodyOf<T>(
    await served(app)
      .get(path)
      .query(query)
      .set(TEST_USER_HEADER, owner())
      .expect(200),
  );

const post = (path: string, body: object = {}) =>
  served(app).post(path).set(TEST_USER_HEADER, owner()).send(body);

// A step may be refused, as when a task has moved on, but it must not fail.
const answered = async (request: ReturnType<typeof post>): Promise<void> => {
  const { status, text } = await request;

  if (status >= 500) {
    throw new Error(`A step was answered with ${status}: ${text}`);
  }
};

const changesAt = <T,>(path: string, since: string | null) =>
  read<Changes<T>>(path, since === null ? {} : { since });

const applied = <T,>(
  held: Held<T> | null,
  got: Changes<T>,
  idOf: (item: T) => string,
): Held<T> => {
  const byId = new Map(got.whole ? [] : held?.byId);

  for (const id of got.removed) {
    byId.delete(id);
  }

  for (const each of got.items) {
    byId.set(idOf(each), each);
  }

  return { byId, position: got.position };
};

const reader = <T,>(path: string, idOf: (item: T) => string) => {
  let held: Held<T> | null = null;
  let whole = true;

  return {
    catchUp: async () => {
      const got = await changesAt<T>(path, held?.position ?? null);
      whole = got.whole;
      held = applied(held, got, idOf);
    },
    items: () => [...(held?.byId.values() ?? [])],
    // Whether its last read got the whole list, and not only what changed.
    whole: () => whole,
  };
};

const textOrder = (a: string, b: string): number => {
  if (a === b) {
    return 0;
  }

  return a < b ? -1 : 1;
};

const newestFirst = <T extends Identified>(
  items: readonly T[],
  timeOf: (item: T) => string,
): T[] =>
  [...items].sort(
    (a, b) => textOrder(timeOf(b), timeOf(a)) || textOrder(b.id, a.id),
  );

const inInboxOrder = (items: readonly InboxItem[]): InboxItem[] =>
  [...items].sort(
    (a, b) => textOrder(b.at, a.at) || textOrder(a.subject, b.subject),
  );

const runsOf = () =>
  reader<RunSummary>(`${teamPath()}/run-changes`, ({ id }) => id);
const chatsOf = () =>
  reader<ChatSummary>(`${teamPath()}/chats/changes`, ({ id }) => id);
const inboxOf = () =>
  reader<InboxItem>(`${inboxPath()}/changes`, ({ subject }) => subject);

const wholeRuns = async () =>
  (await read<{ items: Identified[] }>(`${teamPath()}/runs`)).items;
const wholeChats = async () =>
  (await read<{ items: Identified[] }>(`${teamPath()}/chats`)).items;
const wholeInbox = async () =>
  (await read<{ items: Identified[] }>(inboxPath())).items;

const taskAt = async (
  stationId: string,
  title = 'Drain the queue',
): Promise<TaskResponseDto> =>
  bodyOf<TaskResponseDto>(
    await post(`${linePath()}/stations/${stationId}/tasks`, { title }).expect(
      201,
    ),
  );

const boardTasks = async () =>
  (await read<{ items: TaskResponseDto[] }>(`${teamPath()}/tasks`)).items;

const chatStarted = async (): Promise<string> =>
  bodyOf<Identified>(
    await post(`${teamPath()}/chats`, {
      agentId,
      harness: 'claude-code',
      body: 'Why do retries fail?',
    }).expect(201),
  ).id;

// A task holds its run from before the run is ordered, and has one at a time.
const holds = async (task: TaskResponseDto, run: RunId): Promise<boolean> =>
  (
    await db
      .update(schema.task)
      .set({ currentRunId: run.value })
      .where(and(eq(schema.task.id, task.id), isNull(schema.task.currentRunId)))
      .returning({ id: schema.task.id })
  ).length > 0;

const runOrdered = async (
  at: number,
  holding: readonly string[],
): Promise<{ readonly run: string; readonly task: string }> => {
  const id = RunId.of(randomUUID());
  const free = (await boardTasks()).filter(
    (each) => each.stationId === build && !holding.includes(each.id),
  );
  const task =
    itemAt(free, at % Math.max(free.length, 1)) ?? (await taskAt(build));

  // The line gives a task there a run by itself, and takes it back as no runner of the team can take it.
  await eventually(() => holds(task, id));

  await app.get(DrizzleRunRepository).add(
    Run.enqueue({
      id,
      workspaceId: team.workspaceId,
      harness: HarnessId.of('claude-code'),
      ...orderedFor.holdingTurn(
        task.id,
        task.revision,
        team.teamId,
        'work',
        'task',
      ),
      spec: RunSpec.of({
        checkouts: [],
        command: { executable: 'claude', args: [] },
        briefing: 'Drain the queue.',
        handover: { options: [], noteLimit: 0 },
        resume: {},
      }),
    }),
  );
  await app.get(DrizzleDispatchRepository).add(
    Dispatch.ordered({
      id,
      workspaceId: team.workspaceId,
      teamId: team.teamId,
      subject: {
        kind: 'task',
        taskId: TaskId.of(task.id),
        revision: TaskRevision.of(task.revision),
        stationId: StationId.of(task.stationId),
        driver: 'line',
      },
      configuredAs: null,
      order: runOrderOf(id),
      now: new Date(),
    }).enqueuedAsRun(),
  );

  return { run: id.value, task: task.id };
};

// A queued run is told each time, as why it waits changes without a notice. One that has ended is not.
const runEndedOn = async (task: TaskResponseDto): Promise<string> => {
  const runId = randomUUID();
  const endedAt = new Date();

  await insertRuns(db, {
    id: runId,
    workspaceId: team.workspaceId.value,
    harness: 'claude-code',
    state: 'completed',
    placement: [],
    exitCode: 0,
    endedAt,
    ...requestedByTask(task.id, { teamId: team.teamId.value }),
    spec: {
      command: { executable: 'claude', args: [] },
      briefing: 'Drain the queue.',
      handover: { options: [], noteLimit: 0 },
      resume: {},
    },
  });
  await db.insert(schema.dispatch).values(
    aDispatch({
      runId,
      taskId: task.id,
      workspaceId: team.workspaceId.value,
      teamId: team.teamId.value,
      stationId: task.stationId,
      endedAt,
    }),
  );

  return runId;
};

const noticeRaised = async (): Promise<string> => {
  const id = randomUUID();

  await app.get(DrizzleNoticeRepository).add(
    Notice.create({
      id: NoticeId.of(id),
      workspaceId: WorkspaceId.of(team.workspaceId.value),
      teamId: TeamId.of(team.teamId.value),
      addressee: UserId.of(owner()),
      form: 'ended',
      subject: NoticeSubject.of(`subject ${id}`),
      link: NoticeLink.of({ path: 'lines/line_1', label: 'Open the line' }),
      externalLink: null,
      wording: NoticeWording.of({
        headline: 'The search stalled',
        points: ['Fix the claims.'],
      }),
      autoResolve: false,
      causeSince: null,
      at: new Date(),
    }),
  );

  return id;
};

// A change is listed from its commit on and gets its number a moment later, so a reader that asked in between is told of it twice.
const changesNumbered = () =>
  eventually(
    async () => (await db.select().from(schema.livePendingNotice)).length === 0,
  );

beforeAll(async () => {
  app = await openApp();
  db = app.get(DRIZZLE);
}, 60_000);

const newTeam = async (): Promise<void> => {
  team = await createTeam(
    db,
    app.get(DrizzleTaskRepository),
    `lists-${randomUUID().slice(0, 8)}`,
  );
  build = await agentStationOn(db, team);
  agentId = await agentOn(app, team.teamId.value, team.owner.value);
};

beforeEach(newTeam);

afterAll(async () => {
  await app.close();
});

const KINDS = [
  'start task',
  'park task',
  'assign task',
  'delete task',
  'order run',
  'stop run',
  'start chat',
  'write in chat',
  'read chat',
  'resolve chat',
  'reopen chat',
  'raise notice',
  'resolve notice',
  'reopen notice',
] as const;

interface Step {
  readonly kind: (typeof KINDS)[number];
  readonly at: number;
}

const step: fc.Arbitrary<Step> = fc.record({
  kind: fc.constantFrom(...KINDS),
  at: fc.nat({ max: 5 }),
});

interface Made {
  readonly runs: string[];
  // The tasks that got one of those runs.
  readonly holding: string[];
  readonly chats: string[];
  readonly notices: string[];
}

const taken = async ({ kind, at }: Step, made: Made): Promise<void> => {
  const picked = <T,>(from: readonly T[]) =>
    itemAt(from, at % Math.max(from.length, 1));
  const task = kind.endsWith('task') ? picked(await boardTasks()) : undefined;
  const run = picked(made.runs);
  const chat = picked(made.chats);
  const notice = picked(made.notices);

  switch (kind) {
    case 'start task':
      await taskAt(build);
      return;
    case 'order run':
      {
        const ordered = await runOrdered(at, made.holding);
        made.runs.push(ordered.run);
        made.holding.push(ordered.task);
      }
      return;
    case 'stop run':
      if (run !== undefined) {
        await app
          .get<RunsPort>(RUNS, { strict: false })
          .cancel(RunId.of(run), 'A person stopped it.');
      }
      return;
    case 'start chat':
      made.chats.push(await chatStarted());
      return;
    case 'raise notice':
      made.notices.push(await noticeRaised());
      return;
    case 'park task':
      if (task) {
        await answered(
          post(`${linePath()}/tasks/${task.id}/move`, {
            stationId: team.stationId.value,
            afterTaskId: null,
            revision: task.revision,
          }),
        );
      }
      return;
    case 'assign task':
      if (task) {
        await answered(
          served(app)
            .put(`${teamPath()}/tasks/${task.id}/assignee`)
            .set(TEST_USER_HEADER, owner())
            .send({ assigneeId: at % 2 === 0 ? null : owner() }),
        );
      }
      return;
    case 'delete task':
      if (task) {
        await answered(
          served(app)
            .delete(`${teamPath()}/tasks/${task.id}`)
            .set(TEST_USER_HEADER, owner()),
        );
      }
      return;
    case 'write in chat':
      if (chat !== undefined) {
        await answered(
          post(`${teamPath()}/chats/${chat}/messages`, { body: 'Any news?' }),
        );
      }
      return;
    case 'read chat':
    case 'resolve chat':
    case 'reopen chat':
      if (chat !== undefined) {
        await answered(
          post(`${inboxPath()}/chats/${chat}/${kind.split(' ')[0]}`),
        );
      }
      return;
    case 'resolve notice':
    case 'reopen notice':
      if (notice !== undefined) {
        await answered(
          post(`${inboxPath()}/notices/${notice}/${kind.split(' ')[0]}`),
        );
      }
  }
};

interface Lists {
  readonly runs: readonly Identified[];
  readonly chats: readonly Identified[];
  readonly inbox: readonly Identified[];
}

interface Shown {
  readonly lists: Lists;
  readonly whole: readonly boolean[];
}

interface Read {
  readonly fromChanges: Shown;
  readonly fromTheLists: Lists;
}

const readAlong = async (steps: readonly Step[]): Promise<Read> => {
  await newTeam();
  const made: Made = {
    runs: [],
    holding: [],
    chats: [],
    notices: [],
  };
  const [runs, chats, inbox] = [runsOf(), chatsOf(), inboxOf()];
  const wholeLists = async (): Promise<Lists> => {
    const [ofRuns, ofChats, ofInbox] = await Promise.all([
      wholeRuns(),
      wholeChats(),
      wholeInbox(),
    ]);

    return { runs: ofRuns, chats: ofChats, inbox: ofInbox };
  };
  const caughtUp = async () => {
    await Promise.all([runs.catchUp(), chats.catchUp(), inbox.catchUp()]);
  };
  await caughtUp();

  for (const each of steps) {
    await taken(each, made);
    await caughtUp();
  }

  // Subscribers write after the request ends, so the readers agree once those writes are done.
  const [fromChanges, fromTheLists] = await lastOnceEqual<Shown>(
    async () => {
      await caughtUp();

      return [
        {
          lists: {
            runs: newestFirst(runs.items(), (run) => run.startedAt),
            chats: newestFirst(chats.items(), (chat) => chat.updatedAt),
            inbox: inInboxOrder(inbox.items()).map((each) => each.entry),
          },
          whole: [runs, chats, inbox].map((each) => each.whole()),
        },
        {
          lists: await wholeLists(),
          whole: [false, false, false],
        },
      ];
    },
    { timeout: 8_000, interval: 50 },
  );

  return { fromChanges, fromTheLists: fromTheLists.lists };
};

const PREMISES: Premises<Read> = {
  'a run is listed': ({ fromTheLists }) => fromTheLists.runs.length > 0,
  'a chat is listed': ({ fromTheLists }) => fromTheLists.chats.length > 0,
  'the inbox holds something': ({ fromTheLists }) =>
    fromTheLists.inbox.length > 0,
};

const ONE_OF_EACH = 'a run, a chat and a notice';

oracleProperty({
  id: 'list-changes',
  law: {
    statement:
      'Readers that apply only the changes of the runs, the chats and the inbox show what readers of the whole lists show, once what follows from the last request is written. Once nothing changes any more, they are not given a whole list again.',
    authority:
      "The test this replaces: 'keep readers that apply only the changes equal to readers of the whole lists'.",
    limits:
      'One person in one team, who asks after each of up to ten steps. When a whole list is given again is checked by the tests below.',
  },
  owns: [
    'src/contexts/work/application/queries/handlers/read-inbox-changes.handler.ts#ReadInboxChangesHandler.execute',
    'src/contexts/work/application/queries/handlers/read-run-changes.handler.ts#ReadRunChangesHandler.execute',
    'src/contexts/work/application/queries/handlers/read-chat-changes.handler.ts#ReadChatChangesHandler.execute',
  ],
  histories: {
    arbitrary: fc.array(step, { minLength: 4, maxLength: 10 }),
    runs: 20,
    fixedSeeds: [],
    measured: Object.keys(PREMISES),
    fixed: [
      {
        name: ONE_OF_EACH,
        history: [
          { kind: 'order run', at: 0 },
          { kind: 'start chat', at: 0 },
          { kind: 'raise notice', at: 0 },
          { kind: 'resolve notice', at: 0 },
          { kind: 'stop run', at: 0 },
        ],
        enters: Object.keys(PREMISES),
      },
      {
        // Only the deletion of its task takes a run out of the list. Nothing takes out a chat while its team is there.
        name: 'the task of a run is deleted',
        history: [
          { kind: 'order run', at: 0 },
          { kind: 'stop run', at: 0 },
          { kind: 'delete task', at: 0 },
          { kind: 'raise notice', at: 0 },
        ],
      },
    ],
  },
  timeout: 180_000,
  ...judgedBy<readonly Step[], Read>(
    readAlong,
    [
      // The wrong answer of each is an empty list, which is caught only where the list holds something.
      ...(['runs', 'chats', 'inbox'] as const).map((list) => ({
        law: `a reader of the changes shows the whole list: ${list}`,
        holds: ({ fromChanges, fromTheLists }: Read) =>
          isDeepStrictEqual(fromChanges.lists[list], fromTheLists[list]),
        broken: {
          history: { fixed: ONE_OF_EACH },
          shows: (outcome: Read) => ({
            ...outcome,
            fromChanges: {
              ...outcome.fromChanges,
              lists: { ...outcome.fromChanges.lists, [list]: [] },
            },
          }),
        },
      })),
      {
        law: 'they are not given a whole list while nothing changes',
        holds: ({ fromChanges }) => !fromChanges.whole.includes(true),
        broken: {
          history: { fixed: ONE_OF_EACH },
          shows: (outcome) => ({
            ...outcome,
            fromChanges: {
              ...outcome.fromChanges,
              whole: [true, false, false],
            },
          }),
        },
      },
    ],
    PREMISES,
  ),
});

describe('the changes of the inbox, the runs and the chats', () => {
  it('are empty when nothing changed', async () => {
    await noticeRaised();
    await changesNumbered();
    const start = await changesAt(`${inboxPath()}/changes`, null);

    expect(
      await changesAt(`${inboxPath()}/changes`, start.position),
    ).toMatchObject({ whole: false, items: [], removed: [] });
  });

  it('hold only the run that changed', async () => {
    const [left, changed] = [
      await taskAt(build),
      await taskAt(build, 'Fill the queue'),
    ];
    await runEndedOn(left);
    const runId = await runEndedOn(changed);
    await changesNumbered();
    const start = await changesAt<Identified>(
      `${teamPath()}/run-changes`,
      null,
    );
    expect(start.items).toHaveLength(2);

    await served(app)
      .put(`${teamPath()}/tasks/${changed.id}/assignee`)
      .set(TEST_USER_HEADER, owner())
      .send({ assigneeId: null })
      .expect(200);

    expect(
      await changesAt(`${teamPath()}/run-changes`, start.position),
    ).toMatchObject({ whole: false, items: [{ id: runId }], removed: [] });
  });

  it('hold only the chat that changed', async () => {
    await chatStarted();
    const changed = await chatStarted();
    await changesNumbered();
    const start = await changesAt<Identified>(
      `${teamPath()}/chats/changes`,
      null,
    );
    expect(start.items).toHaveLength(2);

    await post(`${inboxPath()}/chats/${changed}/resolve`).expect((response) =>
      expect(response.status).toBeLessThan(300),
    );

    expect(
      await changesAt(`${teamPath()}/chats/changes`, start.position),
    ).toMatchObject({ whole: false, items: [{ id: changed }], removed: [] });
  });

  it('take a resolved notice out of the inbox', async () => {
    const id = await noticeRaised();
    const start = await changesAt(`${inboxPath()}/changes`, null);
    await post(`${inboxPath()}/notices/${id}/resolve`).expect((response) =>
      expect(response.status).toBeLessThan(300),
    );

    expect(
      await changesAt(`${inboxPath()}/changes`, start.position),
    ).toMatchObject({ whole: false, items: [], removed: [`notice:${id}`] });
  });

  it('are the whole inbox after the person joined another team', async () => {
    const start = await changesAt(`${inboxPath()}/changes`, null);
    const teamId = randomUUID();
    await db.insert(schema.team).values({
      id: teamId,
      workspaceId: team.workspaceId.value,
      key: 'web',
      name: 'Web',
      origin: 'configuration',
    });
    await db.insert(schema.teamMember).values({
      workspaceId: team.workspaceId.value,
      teamId,
      userId: owner(),
    });

    expect(
      (await changesAt(`${inboxPath()}/changes`, start.position)).whole,
    ).toBe(true);
  });
});
