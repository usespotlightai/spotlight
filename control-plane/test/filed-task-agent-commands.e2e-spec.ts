import { randomUUID } from 'node:crypto';

import type { INestApplication } from '@nestjs/common';
import type { DrizzleDatabase } from '@platform/persistence/drizzle/drizzle.client';
import { DRIZZLE } from '@platform/persistence/drizzle/drizzle.constants';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import {
  FILED_TASKS,
  type FiledTasksPort,
} from '@work/application/ports/filed-tasks.port';
import { DrizzleTaskRepository } from '@work/infrastructure/persistence/drizzle/repositories/task.repository';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { openApp } from './support/app';
import * as schema from './support/schema';
import { createTeam } from './support/team';

let app: INestApplication;
let db: DrizzleDatabase;
let tasks: DrizzleTaskRepository;
let team: Awaited<ReturnType<typeof createTeam>>;

beforeAll(async () => {
  app = await openApp();
  db = app.get(DRIZZLE);
  tasks = app.get(DrizzleTaskRepository);
  team = await createTeam(db, tasks, `filed-${randomUUID().slice(0, 8)}`);
}, 60_000);

afterAll(async () => {
  await app.close();
});

const filed = (agentCommands: readonly string[]) =>
  app.get<symbol, FiledTasksPort>(FILED_TASKS).file({
    lineId: team.line.id,
    stationId: team.stationId,
    title: 'Stop bare 404s',
    description: 'Run `spotlight maintenance check -- npm test`.',
    filedBy: team.owner,
    agentCommands,
  });

describe('the agent commands of a filed task', () => {
  it('keeps the agent commands its description has the agent run', async () => {
    const taskId = await filed(['maintenance check']);

    expect(
      (await tasks.find(taskId))?.agentCommands.map((each) => each.value),
    ).toEqual(['maintenance check']);
  });

  it('keeps none for a task filed with none', async () => {
    const taskId = await filed([]);

    expect((await tasks.find(taskId))?.agentCommands).toEqual([]);
  });

  it('reads none for a task stored before tasks kept them', async () => {
    const taskId = randomUUID();

    await db.insert(schema.task).values({
      id: taskId,
      branch: `feat/test-${taskId}`,
      openedFrom: 'spotlight:maintenance',
      workspaceId: team.workspaceId.value,
      stationId: team.stationId.value,
      title: 'Filed before',
      originStationId: team.stationId.value,
      createdById: team.owner.value,
    });

    expect((await tasks.find(TaskId.of(taskId)))?.agentCommands).toEqual([]);
  });
});
