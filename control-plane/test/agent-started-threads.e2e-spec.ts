import { randomUUID } from 'node:crypto';

import type { INestApplication } from '@nestjs/common';
import type { DrizzleDatabase } from '@platform/persistence/drizzle/drizzle.client';
import { DRIZZLE } from '@platform/persistence/drizzle/drizzle.constants';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { openApp, served, TEST_USER_HEADER } from './support/app';
import { bodyOf } from './support/body';
import { eventually } from './support/eventually';
import * as schema from './support/schema';
import { seatTeam } from './support/team';

interface Thread {
  readonly id: string;
  readonly title: string;
  readonly scope: string;
  readonly startedFrom: number | null;
}

describe('a thread that a person starts in the team (e2e)', () => {
  let app: INestApplication;
  let db: DrizzleDatabase;
  let team: string;
  let seat: Awaited<ReturnType<typeof seatTeam>>;
  let juno: string;

  const http = (
    user: string,
    method: 'get' | 'post',
    path: string,
    body?: object,
  ) =>
    served(app)
      [method](`/api/teams/${team}/${path}`)
      .set(TEST_USER_HEADER, user)
      .send(body);

  const threadsFor = async (user: string): Promise<readonly Thread[]> =>
    bodyOf<{ items: Thread[] }>(
      await http(user, 'get', `chats/main/${juno}/threads`).expect(200),
    ).items;

  beforeAll(async () => {
    app = await openApp();
    db = app.get<DrizzleDatabase>(DRIZZLE);
    team = `threads-${randomUUID().slice(0, 8)}`;
    seat = await seatTeam(db, team);
    juno = bodyOf<{ id: string }>(
      await http(seat.member, 'post', 'agents', { name: 'Juno' }).expect(201),
    ).id;
    // Its team chat opens once Work hears of the agent, and a thread takes its limits from there.
    await eventually(
      async () =>
        (await http(seat.member, 'get', `chats/main/${juno}`)).status === 200,
    );
  }, 60_000);

  afterAll(async () => {
    await app.close();
  });

  it('is there for the whole team', async () => {
    const started = bodyOf<Thread>(
      await http(seat.member, 'post', `chats/main/${juno}/threads/new`, {
        body: 'What is still open?',
      }).expect(201),
    );

    expect(started).toMatchObject({
      title: 'What is still open?',
      scope: 'thread',
      startedFrom: null,
    });
    expect((await threadsFor(seat.owner)).map(({ id }) => id)).toEqual([
      started.id,
    ]);
  });

  it('is started by nobody from outside the team', async () => {
    const outsider = randomUUID();
    const before = await threadsFor(seat.owner);

    await db.insert(schema.user).values({
      id: outsider,
      name: 'Cleo',
      email: `${outsider}@example.com`,
    });
    await db
      .insert(schema.workspaceMember)
      .values({ workspaceId: team, userId: outsider, role: 'member' });

    await http(outsider, 'post', `chats/main/${juno}/threads/new`, {
      body: 'Let me in',
    }).expect(404);
    expect(await threadsFor(seat.owner)).toEqual(before);
  });
});
