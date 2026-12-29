import { randomUUID } from 'node:crypto';

import type { INestApplication } from '@nestjs/common';
import type { DrizzleDatabase } from '@platform/persistence/drizzle/drizzle.client';
import { DRIZZLE } from '@platform/persistence/drizzle/drizzle.constants';
import { DrizzleContext } from '@platform/persistence/drizzle/drizzle.context';
import { present } from '@shared-kernel/domain/present.fake-spec';
import { HarnessId } from '@shared-kernel/domain/value-objects/harness-id.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { Task } from '@work/domain/aggregates/task.aggregate';
import { TaskVersionConflictError } from '@work/domain/exceptions/task-version-conflict.error';
import { setupDoneNote } from '@work/domain/services/setup-list';
import { deliveryLineOf } from '@work/domain/value-objects/line-map.fake-spec';
import { TaskNoteBody } from '@work/domain/value-objects/task-note-body.vo';
import { Voice } from '@work/domain/value-objects/voice.vo';
import { DrizzleTaskRepository } from '@work/infrastructure/persistence/drizzle/repositories/task.repository';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { openApp, served, TEST_USER_HEADER } from './support/app';
import { bodyOf } from './support/body';
import { openDatabase, type TestDatabase } from './support/database';
import * as schema from './support/schema';
import { insertStations } from './support/stations';
import { createTeam } from './support/team';

interface PartsReading {
  partsFor: (ids: readonly string[]) => Promise<unknown>;
}

const readsParts = (value: object): value is PartsReading =>
  typeof Reflect.get(value, 'partsFor') === 'function';

const NOW = new Date('2026-01-02T03:04:05.000Z');

const DONE = {
  connectedToGitHub: true,
  hasHarness: true,
  needsModelKey: true,
  hasModelKey: true,
  configured: true,
};

let database: TestDatabase;
let db: DrizzleDatabase;
let tasks: DrizzleTaskRepository;

beforeAll(async () => {
  database = await openDatabase('task_writes');
  db = database.db;
  tasks = new DrizzleTaskRepository(new DrizzleContext(db), {
    dispatch: async () => {},
  });
}, 60_000);

afterAll(async () => {
  await database.close();
});

const withCurrentRun = (task: Task, runId: RunId): Task =>
  Task.rehydrate({ ...task, currentRunId: runId });

describe('writing a task somebody else has written', () => {
  const opened = async () => {
    const { list } = await createTeam(db, tasks, `nolan-${randomUUID()}`);
    const id = list.id;

    const one = await tasks.find(id);
    const other = await tasks.find(id);

    if (!one || !other) {
      throw new Error('the task that was just added could not be read back');
    }

    return { one, other };
  };

  const closed = (task: NonNullable<Awaited<ReturnType<typeof tasks.find>>>) =>
    task.closeConversation({
      line: null,
      body: TaskNoteBody.of('Everything on this list is done.'),
      at: NOW,
      voice: Voice.station(),
    });

  it('takes the first of them', async () => {
    const { one } = await opened();

    await expect(tasks.save(closed(one))).resolves.toBeUndefined();
  });

  it('rejects the second, rather than laying it over the first', async () => {
    const { one, other } = await opened();

    await tasks.save(withCurrentRun(one, RunId.of(randomUUID())));

    await expect(tasks.save(closed(other))).rejects.toBeInstanceOf(
      TaskVersionConflictError,
    );
  });

  it('leaves what the first writer put there', async () => {
    const { one, other } = await opened();
    const runId = RunId.of(randomUUID());

    await tasks.save(withCurrentRun(one, runId));
    await tasks.save(closed(other)).catch(() => {});

    const read = await tasks.find(one.id);

    expect(read?.currentRunId?.value).toBe(runId.value);
  });

  it('takes the same change once it is read again', async () => {
    const { one, other } = await opened();

    await tasks.save(withCurrentRun(one, RunId.of(randomUUID())));
    await tasks.save(closed(other)).catch(() => {});

    const again = await tasks.find(one.id);
    const newNote = setupDoneNote(again?.notes ?? [], DONE, NOW, null);

    await expect(
      tasks.save(present(again).closeConversation(present(newNote))),
    ).resolves.toBeUndefined();
  });

  it('rejects a second write from the same reading', async () => {
    const { one } = await opened();

    await tasks.save(closed(one));

    await expect(
      tasks.save(withCurrentRun(one, RunId.of(randomUUID()))),
    ).rejects.toBeInstanceOf(TaskVersionConflictError);
  });

  it('rejects a write from a reading whose notes came after its row', async () => {
    const { one } = await opened();
    const reading: object = tasks;
    if (!readsParts(reading)) {
      throw new Error('the repository reads no parts');
    }
    const parts = reading.partsFor.bind(tasks);
    const between = vi
      .spyOn(reading, 'partsFor')
      .mockImplementationOnce(async (ids) => {
        await tasks.save(closed(one));
        return parts(ids);
      });

    const torn = await tasks.find(one.id);

    between.mockRestore();
    expect(torn?.notes.length).toBeGreaterThan(one.notes.length);
    await expect(
      tasks.save(withCurrentRun(present(torn), RunId.of(randomUUID()))),
    ).rejects.toBeInstanceOf(TaskVersionConflictError);
  });

  it('keeps a task another writer changed since it was read for deletion', async () => {
    const { one, other } = await opened();
    const runId = RunId.of(randomUUID());

    await tasks.save(withCurrentRun(one, runId));

    await expect(
      tasks.remove(
        other.deleted(
          deliveryLineOf({
            harness: HarnessId.of('dev'),
            workspaceId: other.workspaceId,
            teamId: TeamId.of(randomUUID()),
            newId: randomUUID,
          }),
          new Date(),
        ),
      ),
    ).rejects.toBeInstanceOf(TaskVersionConflictError);
    expect((await tasks.find(one.id))?.currentRunId?.value).toBe(runId.value);
  });
});

describe('a person moving a task by hand', () => {
  const LINE = randomUUID();
  const BACKLOG = randomUUID();
  const BUILD = randomUUID();
  const SHIP = randomUUID();

  let app: INestApplication;
  let team: Awaited<ReturnType<typeof createTeam>>;

  beforeAll(async () => {
    app = await openApp();
    const servedDb = app.get<DrizzleDatabase>(DRIZZLE);
    team = await createTeam(
      servedDb,
      app.get(DrizzleTaskRepository),
      `movers-${randomUUID().slice(0, 8)}`,
    );

    await servedDb.insert(schema.line).values({
      id: LINE,
      workspaceId: team.workspaceId.value,
      teamId: team.teamId.value,
      key: 'delivery',
      name: 'Delivery',
    });
    await insertStations(servedDb, [
      {
        id: BACKLOG,
        workspaceId: team.workspaceId.value,
        lineId: LINE,
        key: 'backlog',
        name: 'Backlog',
        position: 0,
        kind: 'backlog',
      },
      {
        id: BUILD,
        workspaceId: team.workspaceId.value,
        lineId: LINE,
        key: 'build',
        name: 'Build',
        position: 1,
        kind: 'work',
      },
      {
        id: SHIP,
        workspaceId: team.workspaceId.value,
        lineId: LINE,
        key: 'ship',
        name: 'Ship',
        position: 2,
        kind: 'work',
        harness: 'dev',
      },
      {
        id: randomUUID(),
        workspaceId: team.workspaceId.value,
        lineId: LINE,
        key: 'completed',
        name: 'Completed',
        position: 3,
        kind: 'completed',
      },
    ]);
  }, 60_000);

  afterAll(async () => {
    await app.close();
  });

  const taskAt = async (
    stationId: string,
    openedFrom: 'person' | 'spotlight:maintenance' = 'person',
  ) => {
    const id = randomUUID();

    await app
      .get<DrizzleDatabase>(DRIZZLE)
      .insert(schema.task)
      .values({
        id,
        branch: `feat/test-${id}`,
        openedFrom,
        workspaceId: team.workspaceId.value,
        stationId,
        title: 'Drain the queue',
        originStationId: stationId,
        createdById: team.owner.value,
        assigneeId: team.owner.value,
      });

    return id;
  };

  const moving = (taskId: string, stationId: string) =>
    served(app)
      .post(
        `/api/teams/${team.teamId.value}/lines/${LINE}/tasks/${taskId}/move`,
      )
      .set(TEST_USER_HEADER, team.owner.value)
      .send({ stationId, revision: 0 });

  it('denies a move from one work station to another, saying why', async () => {
    const taskId = await taskAt(BUILD);

    const denied = await moving(taskId, SHIP).expect(422);

    expect(bodyOf<{ message: string }>(denied).message).toContain(
      'from Build to Ship',
    );
    expect(
      (await app.get(DrizzleTaskRepository).find(TaskId.of(taskId)))?.stationId
        .value,
    ).toBe(BUILD);
  });

  it('moves a maintenance task from the station it was filed at to another work station, and says so in its moves (R7-6)', async () => {
    const taskId = await taskAt(BUILD, 'spotlight:maintenance');

    const read = bodyOf<{
      handMoves: readonly {
        stationId: string;
        denial: string | null;
        reroutes: boolean;
      }[];
    }>(
      await served(app)
        .get(`/api/teams/${team.teamId.value}/tasks/${taskId}`)
        .set(TEST_USER_HEADER, team.owner.value)
        .expect(200),
    );

    expect(read.handMoves.find((each) => each.stationId === SHIP)).toEqual(
      expect.objectContaining({ denial: null, reroutes: true }),
    );

    const moved = await moving(taskId, SHIP).expect(200);

    expect(bodyOf<{ stationId: string }>(moved).stationId).toBe(SHIP);
  });

  it('parks work from a work station back in the backlog', async () => {
    const taskId = await taskAt(BUILD);

    const parked = await moving(taskId, BACKLOG).expect(200);

    expect(bodyOf<{ stationId: string }>(parked).stationId).toBe(BACKLOG);
  });
});
