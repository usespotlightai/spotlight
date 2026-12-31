import { randomUUID } from 'node:crypto';

import type { INestApplication } from '@nestjs/common';
import { ENV } from '@platform/config/config.constants';
import type { Env } from '@platform/config/env.schema';
import type { DrizzleDatabase } from '@platform/persistence/drizzle/drizzle.client';
import {
  DRIZZLE,
  PG_POOL,
} from '@platform/persistence/drizzle/drizzle.constants';
import { DrizzleTaskRepository } from '@work/infrastructure/persistence/drizzle/repositories/task.repository';
import type { TaskResponseDto } from '@work/presentation/http/dto/task.response.dto';
import { Client, type Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { agentOn } from './support/agent';
import { openApp, served, TEST_USER_HEADER } from './support/app';
import { bodyOf } from './support/body';
import { eventually } from './support/eventually';
import { createTeam } from './support/team';

// More than the connections of the pool, as when many people write to their agents at once.
const AT_ONCE = Array.from({ length: 12 }, (_, at) => at);

interface Identified {
  readonly id: string;
}

describe('chat messages sent at once (e2e)', () => {
  let app: INestApplication;
  let team: Awaited<ReturnType<typeof createTeam>>;
  let task: string;
  let agentId: string;

  const post = (path: string, body: object) =>
    served(app)
      .post(`/api/teams/${team.teamId.value}/${path}`)
      .set(TEST_USER_HEADER, team.owner.value)
      .send(body);

  beforeAll(async () => {
    app = await openApp();
    team = await createTeam(
      app.get<DrizzleDatabase>(DRIZZLE),
      app.get(DrizzleTaskRepository),
      `chats-${randomUUID().slice(0, 8)}`,
    );
    agentId = await agentOn(app, team.teamId.value, team.owner.value);
    task = bodyOf<TaskResponseDto>(
      await post(
        `lines/${team.line.id.value}/stations/${team.stationId.value}/tasks`,
        { title: 'Drain the queue' },
      ).expect(201),
    ).id;
  });

  afterAll(async () => {
    await app.close();
  });

  const chatStarted = async (): Promise<string> =>
    bodyOf<Identified>(
      await post('chats', {
        agentId,
        harness: 'claude-code',
        body: 'Why do retries fail?',
      }).expect(201),
    ).id;

  // Sends all while another client holds the table that each message is first noted in, until the pool has no connection left. From then on each transaction can only read on the connection it holds.
  const whileAllTransact = async <T>(send: () => Promise<T>): Promise<T> => {
    const { DATABASE_URL, DATABASE_POOL_MAX } = app.get<Env>(ENV);
    const pool = app.get<Pool>(PG_POOL);
    const outside = new Client({ connectionString: DATABASE_URL });

    expect(AT_ONCE.length).toBeGreaterThan(DATABASE_POOL_MAX);

    await outside.connect();
    try {
      await outside.query('begin');
      await outside.query('lock table processed_event in share mode');
      const sending = send();
      await eventually(async () => {
        const { rows } = await outside.query(
          `select 1 from pg_locks where not granted and relation = 'processed_event'::regclass and database = (select oid from pg_database where datname = current_database())`,
        );

        return rows.length === DATABASE_POOL_MAX && pool.waitingCount > 0;
      });
      await outside.query('commit');

      return await sending;
    } finally {
      await outside.end();
    }
  };

  it('takes more messages that share a trace at once than the pool has connections', async () => {
    const chats: string[] = [];

    for (const _ of AT_ONCE) {
      chats.push(await chatStarted());
    }

    const statuses = await whileAllTransact(() =>
      Promise.all(
        chats.map(
          async (chat) =>
            (
              await post(`chats/${chat}/messages`, {
                id: randomUUID(),
                body: 'Read this trace.',
                traces: [task],
              })
            ).status,
        ),
      ),
    );

    expect(statuses).toEqual(AT_ONCE.map(() => 204));
  });
});
