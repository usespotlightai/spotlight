import { randomUUID } from 'node:crypto';

import type { INestApplication } from '@nestjs/common';
import type { DrizzleDatabase } from '@platform/persistence/drizzle/drizzle.client';
import { DRIZZLE } from '@platform/persistence/drizzle/drizzle.constants';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import {
  TASK_LOOKUP_READER,
  type TaskLookupReaderPort,
} from '@work/application/ports/task-lookup-reader.port';
import { DrizzleTaskRepository } from '@work/infrastructure/persistence/drizzle/repositories/task.repository';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { openApp } from './support/app';
import * as schema from './support/schema';
import { createTeam } from './support/team';

let app: INestApplication;
let db: DrizzleDatabase;
let team: Awaited<ReturnType<typeof createTeam>>;

const taskWith = async (
  running: boolean,
  kinds: readonly (typeof schema.taskNote.$inferInsert)['kind'][],
): Promise<TaskId> => {
  const id = randomUUID();

  await db.insert(schema.task).values({
    id,
    branch: `feat/test-${id}`,
    openedFrom: 'person',
    workspaceId: team.workspaceId.value,
    stationId: team.stationId.value,
    title: 'Drain the queue',
    originStationId: team.stationId.value,
    createdById: team.owner.value,
    currentRunId: running ? randomUUID() : null,
  });

  for (const [position, kind] of kinds.entries()) {
    await db.insert(schema.taskNote).values({
      taskId: id,
      position,
      station: 'Backlog',
      stationId: team.stationId.value,
      body: 'Which bucket?',
      at: new Date(),
      voice: 'person',
      authorId: team.owner.value,
      kind,
    });
  }

  return TaskId.of(id);
};

beforeAll(async () => {
  app = await openApp();
  db = app.get(DRIZZLE);
  team = await createTeam(
    db,
    app.get(DrizzleTaskRepository),
    `working-${randomUUID().slice(0, 8)}`,
  );
}, 60_000);

afterAll(async () => {
  await app.close();
});

describe('whether a task is being worked on', () => {
  it.each([
    ['holds no run', false, [], false],
    ['holds a run', true, ['message'], true],
    ['waits for a person', true, ['asked', 'message'], false],
    ['has its answer', true, ['asked', 'answered'], true],
    ['asked again', true, ['asked', 'answered', 'asked'], false],
    ['moved on', true, ['asked', 'passed'], true],
  ] as const)(
    'reads the same as the task says when it %s',
    async (_state, running, kinds, working) => {
      const id = await taskWith(running, kinds);

      const read = await app
        .get<TaskLookupReaderPort>(TASK_LOOKUP_READER)
        .find(id);
      const task = await app.get(DrizzleTaskRepository).find(id);

      expect(read?.working).toBe(working);
      expect(task?.working).toBe(working);
    },
  );
});
