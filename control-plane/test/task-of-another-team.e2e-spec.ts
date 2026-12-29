import { randomUUID } from 'node:crypto';

import type { INestApplication } from '@nestjs/common';
import type { DrizzleDatabase } from '@platform/persistence/drizzle/drizzle.client';
import { DRIZZLE } from '@platform/persistence/drizzle/drizzle.constants';
import { DrizzleTaskRepository } from '@work/infrastructure/persistence/drizzle/repositories/task.repository';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { openApp, served, TEST_USER_HEADER } from './support/app';
import { addedTask, type CreatedTeam, createTeam } from './support/team';

type Asked = {
  readonly method: 'get' | 'post' | 'put' | 'delete';
  readonly path: string;
  readonly body?: object;
};

describe('a task of another team (e2e)', () => {
  let app: INestApplication;
  let team: CreatedTeam;
  let theirTask: string;

  beforeAll(async () => {
    app = await openApp();
    const db = app.get<DrizzleDatabase>(DRIZZLE);
    const tasks = app.get(DrizzleTaskRepository);
    team = await createTeam(db, tasks, `one-${randomUUID().slice(0, 8)}`);
    const other = await createTeam(
      db,
      tasks,
      `other-${randomUUID().slice(0, 8)}`,
    );
    theirTask = (await addedTask(tasks, other)).id.value;
  }, 60_000);

  afterAll(async () => {
    await app.close();
  });

  const answerTo = async (taskId: string, asking: (id: string) => Asked) => {
    const { method, path, body } = asking(taskId);
    const answer = await served(app)
      [method](`/api/teams/${team.teamId.value}${path}`)
      .set(TEST_USER_HEADER, team.owner.value)
      .send(body);

    return {
      status: answer.status,
      type: answer.type,
      text: answer.text.replaceAll(taskId, '<task>'),
    };
  };

  const linePath = () => `/lines/${team.line.id.value}`;

  const moving =
    (revision: number) =>
    (id: string): Asked => ({
      method: 'post',
      path: `${linePath()}/tasks/${id}/move`,
      body: { stationId: team.stationId.value, revision },
    });

  const onTask =
    (method: Asked['method'], rest = '', body?: object) =>
    (id: string): Asked => ({ method, path: `/tasks/${id}${rest}`, body });

  it.each<[string, (id: string) => Asked]>([
    ['moved from the revision it is at', moving(0)],
    ['moved from another revision', moving(7)],
    [
      'named as the one to go below',
      (id) => ({
        method: 'post',
        path: `${linePath()}/tasks/${team.list.id.value}/move`,
        body: {
          stationId: team.stationId.value,
          revision: 0,
          afterTaskId: id,
        },
      }),
    ],
    [
      'named as a blocker of a new task',
      (id) => ({
        method: 'post',
        path: `${linePath()}/stations/${team.stationId.value}/tasks`,
        body: { title: 'Drain the queue', blockedBy: [id] },
      }),
    ],
    [
      'named as a blocker of a task',
      (id) => ({
        method: 'put',
        path: `/tasks/${team.list.id.value}/blocked-by`,
        body: { blockedBy: [id] },
      }),
    ],
    ['blocked', onTask('put', '/blocked-by', { blockedBy: [] })],
    ['read', onTask('get')],
    ['deleted', onTask('delete')],
    ['assigned', onTask('put', '/assignee', { assigneeId: null })],
    ['resumed', onTask('post', '/resume', { next: 'continue' })],
    ['written to', onTask('post', '/messages', { body: 'Hello' })],
    ['started', onTask('post', '/start')],
    ['started over', onTask('post', '/start-over')],
    ['asked for its proposals', onTask('get', '/proposals')],
    ['asked to take a proposal', onTask('post', '/proposals/1/acceptance')],
  ])('is answered as one that does not exist when %s', async (_, asking) => {
    const unknown = await answerTo(randomUUID(), asking);

    expect(unknown.status).toBe(404);
    expect(await answerTo(theirTask, asking)).toEqual(unknown);
  });
});
