import { randomUUID } from 'node:crypto';

import { Work } from '@maintenance/infrastructure/acl/work.adapter';
import type { DrizzleDatabase } from '@platform/persistence/drizzle/drizzle.client';
import { DrizzleContext } from '@platform/persistence/drizzle/drizzle.context';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import type { FiledTasksPort } from '@work/application/ports/filed-tasks.port';
import type { TaskRunOutputsPort } from '@work/application/ports/task-run-outputs.port';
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
  database = await openDatabase('merged_pull_requests_reader');
  db = database.db;
  history = new DrizzleTaskHistory(new DrizzleContext(db));
  work = new Work(
    history,
    partial<WorkTaskLookupPort>({}),
    partial<FiledTasksPort>({}),
    partial<TaskRunOutputsPort>({}),
  );
}, 60_000);

afterAll(async () => {
  await database.close();
});

const at = (minute: number): Date =>
  new Date(`2026-11-20T10:${String(minute).padStart(2, '0')}:00.000Z`);

const taskWithRuns = async () => {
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

  await run(implementation, at(1));
  await run(review, at(5));

  return { taskId: TaskId.of(taskId), implementation, review };
};

describe('the merged pull requests of tasks', () => {
  it('reads the pull requests of tasks that merged, with the time each merged', async () => {
    const { taskId } = await taskWithRuns();
    const other = await taskWithRuns();
    const url = (number: number) =>
      `https://github.com/acme/api/pull/${number}`;
    await db.insert(schema.taskPullRequest).values([
      {
        workspaceId: 'ws_1',
        taskId: taskId.value,
        url: url(1),
        openedAt: at(1),
        closedAt: at(3),
        merged: false,
      },
      {
        workspaceId: 'ws_1',
        taskId: taskId.value,
        url: url(2),
        openedAt: at(4),
        closedAt: at(12),
        merged: true,
      },
      {
        workspaceId: 'ws_1',
        taskId: other.taskId.value,
        url: url(3),
        openedAt: at(4),
        closedAt: null,
        merged: false,
      },
    ]);

    expect(await work.mergedPullRequests([taskId, other.taskId])).toEqual([
      { taskId, url: url(2), mergedAt: at(12) },
    ]);
    expect(await work.mergedPullRequests([])).toEqual([]);
  });

  it('reads the tasks with a run at the stations that merged after a time, each once', async () => {
    const atImplementation = await taskWithRuns();
    const elsewhere = await taskWithRuns();
    const url = (number: number) =>
      `https://github.com/acme/api/pull/${number}`;
    await db.insert(schema.taskPullRequest).values([
      {
        workspaceId: 'ws_1',
        taskId: atImplementation.taskId.value,
        url: url(10),
        openedAt: at(1),
        closedAt: at(20),
        merged: true,
      },
      {
        workspaceId: 'ws_1',
        taskId: atImplementation.taskId.value,
        url: url(11),
        openedAt: at(1),
        closedAt: at(8),
        merged: true,
      },
      {
        workspaceId: 'ws_1',
        taskId: elsewhere.taskId.value,
        url: url(12),
        openedAt: at(1),
        closedAt: at(20),
        merged: true,
      },
    ]);

    expect(
      await work.tasksMergedAt(
        [StationId.of(atImplementation.implementation)],
        at(10),
      ),
    ).toEqual([{ taskId: atImplementation.taskId, mergedAt: at(20) }]);
    expect(await work.tasksMergedAt([], at(10))).toEqual([]);
  });
});
