import { randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';

import type { INestApplication } from '@nestjs/common';
import { LiveNotices } from '@platform/live/live-notices';
import type { DrizzleDatabase } from '@platform/persistence/drizzle/drizzle.client';
import { DRIZZLE } from '@platform/persistence/drizzle/drizzle.constants';
import {
  liveChannel,
  liveNotice,
  livePendingNotice,
} from '@platform/persistence/drizzle/schemas/live.schema';
import { itemAt } from '@shared-kernel/domain/item-at';
import { oracleProperty } from '@tanstack/oracles';
import { DrizzleTaskRepository } from '@work/infrastructure/persistence/drizzle/repositories/task.repository';
import { dispatch } from '@work/infrastructure/persistence/drizzle/schemas/dispatch.schema';
import {
  workLine,
  workStation,
} from '@work/infrastructure/persistence/drizzle/schemas/work-station.schema';
import type {
  BoardChangesResponseDto,
  TaskResponseDto,
} from '@work/presentation/http/dto/task.response.dto';
import fc from 'fast-check';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { openApp, served, TEST_USER_HEADER } from './support/app';
import { bodyOf } from './support/body';
import { lastOnceEqual } from './support/last-once-equal';
import { judgedBy } from './support/laws.mjs';
import * as schema from './support/schema';
import { and, eq, lte } from './support/sql';
import { createTeam } from './support/team';

let app: INestApplication;
let db: DrizzleDatabase;
let team: Awaited<ReturnType<typeof createTeam>>;

beforeAll(async () => {
  app = await openApp();
  db = app.get(DRIZZLE);
}, 60_000);

beforeEach(async () => {
  team = await createTeam(
    db,
    app.get(DrizzleTaskRepository),
    `board-${randomUUID().slice(0, 8)}`,
  );
});

afterAll(async () => {
  await app.close();
});

const teamPath = () => `/api/teams/${team.teamId.value}`;
const linePath = () => `${teamPath()}/lines/${team.line.id.value}`;
const channel = () => `workspace:${team.workspaceId.value}`;
const owner = () => team.owner.value;

const changesSince = async (
  since: string | null,
  by = owner(),
): Promise<BoardChangesResponseDto> =>
  bodyOf<BoardChangesResponseDto>(
    await served(app)
      .get(`${teamPath()}/board-changes`)
      .query(since === null ? {} : { since })
      .set(TEST_USER_HEADER, by)
      .expect(200),
  );

const listed = async (): Promise<readonly TaskResponseDto[]> =>
  bodyOf<{ items: TaskResponseDto[] }>(
    await served(app)
      .get(`${teamPath()}/tasks`)
      .set(TEST_USER_HEADER, owner())
      .expect(200),
  ).items;

const added = async (title = 'Drain the queue'): Promise<TaskResponseDto> =>
  bodyOf<TaskResponseDto>(
    await served(app)
      .post(`${linePath()}/stations/${team.stationId.value}/tasks`)
      .set(TEST_USER_HEADER, owner())
      .send({ title })
      .expect(201),
  );

const blocked = (taskId: string, blockedBy: readonly string[]) =>
  served(app)
    .put(`${teamPath()}/tasks/${taskId}/blocked-by`)
    .set(TEST_USER_HEADER, owner())
    .send({ blockedBy });

const assigned = (taskId: string, assigneeId: string | null) =>
  served(app)
    .put(`${teamPath()}/tasks/${taskId}/assignee`)
    .set(TEST_USER_HEADER, owner())
    .send({ assigneeId });

const moved = (
  task: TaskResponseDto,
  stationId: string,
  afterTaskId: string | null,
) =>
  served(app)
    .post(`${linePath()}/tasks/${task.id}/move`)
    .set(TEST_USER_HEADER, owner())
    .send({ stationId, afterTaskId, revision: task.revision });

const deleted = (taskId: string) =>
  served(app)
    .delete(`${teamPath()}/tasks/${taskId}`)
    .set(TEST_USER_HEADER, owner());

interface Held {
  readonly byId: ReadonlyMap<string, BoardChangesResponseDto['tasks'][number]>;
  readonly position: string;
}

const applied = (held: Held | null, got: BoardChangesResponseDto): Held => {
  const byId = new Map(got.whole ? [] : held?.byId);

  for (const id of got.removed) {
    byId.delete(id);
  }

  for (const each of got.tasks) {
    byId.set(each.task.id, each);
  }

  return { byId, position: got.position };
};

const textOrder = (a: string, b: string): number => {
  if (a === b) {
    return 0;
  }

  return a < b ? -1 : 1;
};

const shownFrom = (held: Held): readonly TaskResponseDto[] =>
  [...held.byId.values()]
    .sort(
      (a, b) => textOrder(a.rank, b.rank) || textOrder(a.task.id, b.task.id),
    )
    .map((each) => each.task);

type Step =
  | { readonly kind: 'add' }
  | { readonly kind: 'assign'; readonly at: number; readonly take: boolean }
  | { readonly kind: 'block'; readonly at: number; readonly by: number[] }
  | { readonly kind: 'reorder'; readonly at: number; readonly after: number }
  | { readonly kind: 'complete'; readonly at: number }
  | { readonly kind: 'delete'; readonly at: number }
  | { readonly kind: 'read' };

const SETTLED = { timeout: 5_000, interval: 20 };

const at = fc.nat({ max: 5 });

const step: fc.Arbitrary<Step> = fc.oneof(
  fc.record({ kind: fc.constant('add' as const) }),
  fc.record({ kind: fc.constant('assign' as const), at, take: fc.boolean() }),
  fc.record({
    kind: fc.constant('block' as const),
    at,
    by: fc.array(at, { maxLength: 2 }),
  }),
  fc.record({ kind: fc.constant('reorder' as const), at, after: at }),
  fc.record({ kind: fc.constant('complete' as const), at }),
  fc.record({ kind: fc.constant('delete' as const), at }),
  fc.record({ kind: fc.constant('read' as const) }),
);

const taken = async (each: Step): Promise<void> => {
  if (each.kind === 'add') {
    await added(`Task ${randomUUID().slice(0, 4)}`);
    return;
  }

  if (each.kind === 'read') {
    return;
  }

  const tasks = await listed();
  const task = itemAt(tasks, each.at % Math.max(tasks.length, 1));

  if (!task) {
    return;
  }

  switch (each.kind) {
    case 'assign':
      await assigned(task.id, each.take ? owner() : null);
      return;
    case 'block':
      await blocked(
        task.id,
        each.by.flatMap((other) => {
          const found = itemAt(tasks, other % tasks.length);

          return found && found.id !== task.id ? [found.id] : [];
        }),
      );
      return;
    case 'reorder': {
      const after = itemAt(tasks, each.after % tasks.length);

      await moved(
        task,
        task.stationId,
        after && after.id !== task.id ? after.id : null,
      );
      return;
    }
    case 'complete':
      await moved(task, team.line.completed.id.value, null);
      return;
    case 'delete':
      await deleted(task.id);
  }
};

interface Shown {
  readonly tasks: readonly TaskResponseDto[];
  // Whether the last read got the whole board, and not only what changed.
  readonly whole: boolean;
}

interface Read {
  readonly fromChanges: Shown;
  readonly fromTheBoard: readonly TaskResponseDto[];
}

const readAlong = async (steps: readonly Step[]): Promise<Read> => {
  await added();
  let held = applied(null, await changesSince(null));

  const caughtUp = async () => {
    const got = await changesSince(held.position);
    held = applied(held, got);

    return got.whole;
  };

  for (const each of steps) {
    await taken(each);
    await caughtUp();
  }

  // Subscribers write after the request ends, so the two readers agree once those writes are done.
  const [fromChanges, fromTheBoard] = await lastOnceEqual<Shown>(async () => {
    const whole = await caughtUp();

    return [
      { tasks: shownFrom(held), whole },
      { tasks: await listed(), whole: false },
    ];
  }, SETTLED);

  return { fromChanges, fromTheBoard: fromTheBoard.tasks };
};

const TWO_ADDED = 'two more tasks, and one of them done';

oracleProperty({
  id: 'board-changes',
  law: {
    statement:
      'A reader that applies only the changes of a team’s board shows what a reader of the whole board shows, once what follows from the last request is written. Once nothing changes any more, it is not given the whole board again.',
    authority:
      "The test this replaces: 'keep a reader that applies only the changes equal to a reader of the whole board'.",
    limits:
      'One person, who asks after each of up to ten steps on the first six tasks. The histories of one test share a team, so its board grows. When the whole board is given again is checked by the tests below.',
  },
  owns: [
    'src/contexts/work/application/queries/handlers/read-board-changes.handler.ts#ReadBoardChangesHandler.execute',
  ],
  histories: {
    arbitrary: fc.array(step, { minLength: 3, maxLength: 10 }),
    runs: 12,
    fixedSeeds: [],
    fixed: [
      {
        name: TWO_ADDED,
        history: [
          { kind: 'add' },
          { kind: 'add' },
          { kind: 'complete', at: 1 },
        ],
      },
    ],
  },
  ...judgedBy<readonly Step[], Read>(readAlong, [
    {
      law: 'a reader of the changes shows the whole board',
      holds: ({ fromChanges, fromTheBoard }) =>
        isDeepStrictEqual(fromChanges.tasks, fromTheBoard),
      broken: {
        history: { fixed: TWO_ADDED },
        shows: (outcome) => ({
          ...outcome,
          fromChanges: {
            ...outcome.fromChanges,
            tasks: outcome.fromChanges.tasks.slice(1),
          },
        }),
      },
    },
    {
      law: 'it is not given the whole board while nothing changes',
      holds: ({ fromChanges }) => !fromChanges.whole,
      broken: {
        history: { fixed: TWO_ADDED },
        shows: (outcome) => ({
          ...outcome,
          fromChanges: { ...outcome.fromChanges, whole: true },
        }),
      },
    },
  ]),
});

describe('the changes of a team’s board', () => {
  it('hold only the task that changed, and nothing when none did', async () => {
    await added('Left alone');
    const task = await added();
    const start = await changesSince(null);

    expect(start.whole).toBe(true);
    expect(start.tasks).toHaveLength(2);

    await assigned(task.id, null).expect(200);
    const changed = await changesSince(start.position);

    expect(changed).toMatchObject({
      whole: false,
      removed: [],
      tasks: [{ task: { id: task.id, assignee: null } }],
    });
    expect(await changesSince(changed.position)).toEqual({
      whole: false,
      tasks: [],
      removed: [],
      position: changed.position,
    });
  });

  it('name the tasks that link to a changed task', async () => {
    const blocker = await added('First');
    const waiting = await added('Second');
    await blocked(waiting.id, [blocker.id]).expect(200);
    const start = await changesSince(null);

    await assigned(blocker.id, null).expect(200);

    const changed = await changesSince(start.position);
    expect(changed.whole).toBe(false);
    expect(changed.tasks.map((each) => each.task.id).sort()).toEqual(
      [blocker.id, waiting.id].sort(),
    );
  });

  it('follow a run to its task', async () => {
    const task = await added();
    const start = await changesSince(null);
    const runId = randomUUID();
    await db.insert(dispatch).values({
      id: runId,
      workspaceId: team.workspaceId.value,
      teamId: team.teamId.value,
      kind: 'task',
      taskId: task.id,
      taskRevision: task.revision,
      stationId: task.stationId,
      orderedAt: new Date(),
    });
    await db.insert(livePendingNotice).values({
      channel: channel(),
      topic: 'run',
      ids: { runId },
    });

    const changed = await changesSince(start.position);
    expect(changed.whole).toBe(false);
    expect(changed.tasks.map((each) => each.task.id)).toEqual([task.id]);
  });

  it('hold a task once a person drops a start its station can no longer make', async () => {
    const task = await added();
    await db
      .update(schema.task)
      .set({
        notStartedStationId: task.stationId,
        notStartedHarness: 'claude-code',
      })
      .where(eq(schema.task.id, task.id));
    const start = await changesSince(null);
    expect(start.tasks[0]?.task.runNotStarted).not.toBeNull();

    await served(app)
      .post(`${teamPath()}/tasks/${task.id}/start`)
      .set(TEST_USER_HEADER, owner())
      .send({})
      .expect((response) => expect(response.status).toBeLessThan(300));

    const changed = await changesSince(start.position);
    expect(changed).toMatchObject({
      whole: false,
      tasks: [{ task: { id: task.id, runNotStarted: null } }],
    });
  });

  it('hold a committed change whose notice has no number yet, and again once it has one', async () => {
    const task = await added();
    const start = await changesSince(null);
    const laterThanTheAppSweeps = Date.now() + 5 * 60_000;
    await db.insert(livePendingNotice).values({
      channel: channel(),
      topic: 'task',
      ids: { taskId: task.id },
      recordedAt: new Date(laterThanTheAppSweeps),
    });

    const early = await changesSince(start.position);
    expect(early.tasks.map((each) => each.task.id)).toEqual([task.id]);
    expect(early.position).toBe(start.position);

    expect(
      await app
        .get(LiveNotices)
        .publishLeft(new Date(laterThanTheAppSweeps + 1_000), 100),
    ).toBeGreaterThan(0);

    const numbered = await changesSince(start.position);
    expect(numbered.tasks.map((each) => each.task.id)).toEqual([task.id]);
    expect(numbered.position).not.toBe(start.position);
    expect((await changesSince(numbered.position)).tasks).toEqual([]);
  });

  it('are the whole board when the log no longer holds what was missed', async () => {
    const task = await added();
    const start = await changesSince(null);
    await assigned(task.id, null).expect(200);
    await assigned(task.id, owner()).expect(200);
    const [head] = await db
      .select({ at: liveChannel.lastSequence })
      .from(liveChannel)
      .where(eq(liveChannel.channel, channel()));
    await db
      .delete(liveNotice)
      .where(
        and(
          eq(liveNotice.channel, channel()),
          lte(liveNotice.sequence, head.at - 1),
        ),
      );

    expect((await changesSince(start.position)).whole).toBe(true);
  });

  it.each([['not a position'], ['999999.0.member'], ['']])(
    'are the whole board for the position "%s"',
    async (since) => {
      await added();

      expect((await changesSince(since)).whole).toBe(true);
    },
  );

  it('are the whole board after a line of the workspace changed', async () => {
    await added();
    const start = await changesSince(null);
    await db
      .insert(workLine)
      .values({ lineId: team.line.id.value, lineVersion: 7 })
      .onConflictDoUpdate({
        target: workLine.lineId,
        set: { lineVersion: 7 },
      });

    expect((await changesSince(start.position)).whole).toBe(true);
    expect(
      await db
        .select({ id: workStation.stationId })
        .from(workStation)
        .where(eq(workStation.lineId, team.line.id.value)),
    ).not.toEqual([]);
  });

  it('are the whole board once the reader’s rights on the team change, and nothing once they are gone', async () => {
    const reader = randomUUID();
    const workspaceId = team.workspaceId.value;
    await db.insert(schema.user).values({
      id: reader,
      name: 'Dee',
      email: `${reader}@example.com`,
    });
    await db
      .insert(schema.workspaceMember)
      .values({ workspaceId, userId: reader, role: 'member' });
    await added();
    const start = await changesSince(null, reader);
    expect((await changesSince(start.position, reader)).whole).toBe(false);

    await db.insert(schema.teamMember).values({
      workspaceId,
      teamId: team.teamId.value,
      userId: reader,
    });
    expect((await changesSince(start.position, reader)).whole).toBe(true);

    await served(app)
      .get(`${teamPath()}/board-changes`)
      .query({ since: start.position })
      .set(TEST_USER_HEADER, randomUUID())
      .expect(404);
  });
});
