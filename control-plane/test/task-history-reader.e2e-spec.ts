import { randomUUID } from 'node:crypto';

import { Work } from '@maintenance/infrastructure/acl/work.adapter';
import type { DrizzleDatabase } from '@platform/persistence/drizzle/drizzle.client';
import { DrizzleContext } from '@platform/persistence/drizzle/drizzle.context';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import type { FiledTasksPort } from '@work/application/ports/filed-tasks.port';
import type { WorkTaskLookupPort } from '@work/application/ports/work-task-lookup.port';
import { DrizzleTaskHistory } from '@work/infrastructure/persistence/drizzle/readers/task-history.reader';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { openDatabase, type TestDatabase } from './support/database';
import { insertRuns } from './support/ended-runs';
import { endingFor } from './support/run-ended';
import { aDispatch, requestedByTask } from './support/runs';
import * as schema from './support/schema';
import { insertStations } from './support/stations';

let database: TestDatabase;
let db: DrizzleDatabase;
let history: DrizzleTaskHistory;
let work: Work;

beforeAll(async () => {
  database = await openDatabase('task_history_reader');
  db = database.db;
  history = new DrizzleTaskHistory(new DrizzleContext(db));
  work = new Work(
    history,
    partial<WorkTaskLookupPort>({}),
    partial<FiledTasksPort>({}),
  );
}, 60_000);

afterAll(async () => {
  await database.close();
});

const at = (minute: number): Date =>
  new Date(`2026-11-20T10:${String(minute).padStart(2, '0')}:00.000Z`);

const sentBackTask = async () => {
  const lineId = randomUUID();
  const implementation = randomUUID();
  const review = randomUUID();
  const taskId = randomUUID();

  await db.insert(schema.line).values({
    id: lineId,
    key: `delivery-${lineId}`,
    workspaceId: 'ws_1',
    teamId: 'team_1',
    name: 'Delivery',
  });
  await insertStations(db, [
    {
      id: implementation,
      key: 'implementation',
      workspaceId: 'ws_1',
      lineId,
      name: 'Implementation',
      position: 0,
    },
    {
      id: review,
      key: 'code-review',
      workspaceId: 'ws_1',
      lineId,
      name: 'Code Review',
      position: 1,
    },
  ]);
  await db.insert(schema.task).values({
    id: taskId,
    branch: `feat/test-${taskId}`,
    openedFrom: 'person',
    workspaceId: 'ws_1',
    stationId: implementation,
    title: 'Add the incident search',
  });

  const run = async (stationId: string, orderedAt: Date): Promise<string> => {
    const id = randomUUID();
    await insertRuns(db, {
      id,
      workspaceId: 'ws_1',
      harness: 'dev',
      ...requestedByTask(taskId, { teamId: 'team_1' }),
      state: 'completed',
      ...endingFor('completed'),
      spec: {
        command: { executable: 'sh', args: [] },
        briefing: 'Add the incident search.',
        handover: { options: ['done'], noteLimit: 0 },
        resume: {},
      },
      createdAt: orderedAt,
    });
    await db.insert(schema.dispatch).values(
      aDispatch({
        runId: id,
        taskId,
        stationId,
        teamId: 'team_1',
        orderedAt,
      }),
    );
    return id;
  };

  const built = await run(implementation, at(1));
  const reviewed = await run(review, at(5));
  await db.insert(schema.taskNote).values([
    {
      taskId,
      position: 0,
      station: 'Implementation',
      stationId: implementation,
      body: 'Added the search.',
      at: at(4),
      voice: 'station',
      runId: built,
      kind: 'passed',
    },
    {
      taskId,
      position: 1,
      station: 'Code Review',
      stationId: review,
      body: 'medium: the new endpoint has no tests.',
      at: at(9),
      voice: 'station',
      runId: reviewed,
      kind: 'passed',
    },
  ]);

  return { taskId: TaskId.of(taskId), implementation, built, reviewed };
};

describe('the history of a task', () => {
  it('reads the note a run passed the task on with', async () => {
    const { taskId, reviewed } = await sentBackTask();

    expect(await history.passedNote(taskId, RunId.of(reviewed))).toEqual(
      expect.objectContaining({
        position: 1,
        voice: 'station',
        text: 'medium: the new endpoint has no tests.',
      }),
    );
    expect(await history.passedNote(taskId, RunId.of(randomUUID()))).toBe(null);
  });

  it('finds the run a reviewing run reviewed: the one ordered before it', async () => {
    const { taskId, implementation, built, reviewed } = await sentBackTask();

    const found = await work.runBefore(taskId, RunId.of(reviewed), at(9));

    expect(found?.runId.value).toBe(built);
    expect(found?.stationId.value).toBe(implementation);
  });

  it('finds no reviewed run when the pass was not the latest run', async () => {
    const { taskId, built } = await sentBackTask();

    expect(await work.runBefore(taskId, RunId.of(built), at(9))).toBe(null);
  });
});
