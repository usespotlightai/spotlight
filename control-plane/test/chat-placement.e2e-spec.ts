import { randomUUID } from 'node:crypto';

import type { INestApplication } from '@nestjs/common';
import type { DrizzleDatabase } from '@platform/persistence/drizzle/drizzle.client';
import { DRIZZLE } from '@platform/persistence/drizzle/drizzle.constants';
import { firstOf } from '@shared-kernel/domain/item-at';
import { DrizzleTaskRepository } from '@work/infrastructure/persistence/drizzle/repositories/task.repository';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { agentOn } from './support/agent';
import { openApp, served, TEST_USER_HEADER } from './support/app';
import { bodyOf } from './support/body';
import { eventually } from './support/eventually';
import * as schema from './support/schema';
import { insertStations } from './support/stations';
import { createTeam } from './support/team';

const API = 'acme/api';
const WEB = 'acme/web';

let app: INestApplication;
let db: DrizzleDatabase;
let team: Awaited<ReturnType<typeof createTeam>>;
let agentId: string;

const lineWorking = async (of: {
  readonly id: string;
  readonly createdAt: string;
  readonly repository: string;
  readonly image: string;
}): Promise<void> => {
  const { workspaceId, teamId } = team;
  const lineId = `${of.id}-${randomUUID()}`;

  await db.insert(schema.line).values({
    id: lineId,
    workspaceId: workspaceId.value,
    teamId: teamId.value,
    key: `line-${of.id}`,
    name: `Line ${of.id}`,
    createdAt: new Date(of.createdAt),
  });
  await insertStations(
    db,
    (['backlog', 'completed'] as const).map((kind, position) => ({
      id: randomUUID(),
      workspaceId: workspaceId.value,
      lineId,
      key: kind,
      name: kind,
      position,
      kind,
    })),
  );
  await db.insert(schema.lineRepository).values({
    lineId,
    repository: of.repository,
    image: of.image,
  });
};

const starting = (
  repositories: readonly string[],
  body = 'Why do retries fail?',
) =>
  served(app)
    .post(`/api/teams/${team.teamId.value}/chats`)
    .set(TEST_USER_HEADER, team.owner.value)
    .send({
      agentId,
      harness: 'claude-code',
      body,
      repositories,
    });

beforeAll(async () => {
  app = await openApp();
  db = app.get(DRIZZLE);
  team = await createTeam(
    db,
    app.get(DrizzleTaskRepository),
    `chat-placement-${randomUUID().slice(0, 8)}`,
  );
  agentId = await agentOn(app, team.teamId.value, team.owner.value);
  // The ids sort against the ages, so the order of the ids cannot pass for the order of the ages.
  await lineWorking({
    id: 'b',
    createdAt: '2026-01-01T00:00:00.000Z',
    repository: API,
    image: 'node:22',
  });
  await lineWorking({
    id: 'a',
    createdAt: '2026-01-02T00:00:00.000Z',
    repository: API,
    image: 'node:24',
  });
  await lineWorking({
    id: 'c',
    createdAt: '2026-01-03T00:00:00.000Z',
    repository: WEB,
    image: 'python:3',
  });
});

afterAll(async () => {
  await app.close();
});

describe('where a chat runs when the lines of its team run differently', () => {
  it('runs in the image of the oldest line that works in its repository', async () => {
    const { id } = bodyOf<{ readonly id: string }>(
      await starting([API]).expect(201),
    );
    const run = await eventually(async () =>
      firstOf(
        await db
          .select({ image: schema.run.placementImage })
          .from(schema.run)
          .where(eq(schema.run.requesterId, id)),
      ),
    );

    expect(run.image).toBe('node:22');
  });

  it('starts from a message that holds a character Postgres refuses', async () => {
    const { id } = bodyOf<{ readonly id: string }>(
      await starting([API], `Why a${String.fromCharCode(0)}b?`).expect(201),
    );

    expect(
      await db
        .select({ body: schema.chatMessage.body })
        .from(schema.chatMessage)
        .where(eq(schema.chatMessage.chatId, id)),
    ).toEqual([{ body: 'Why a\uFFFDb?' }]);
  });

  it('refuses repositories that no line works in together', async () => {
    await starting([API, WEB]).expect(409);
  });
});
