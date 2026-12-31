import { randomUUID } from 'node:crypto';

import type { INestApplication } from '@nestjs/common';
import type { DrizzleDatabase } from '@platform/persistence/drizzle/drizzle.client';
import { DRIZZLE } from '@platform/persistence/drizzle/drizzle.constants';
import { DrizzleTaskRepository } from '@work/infrastructure/persistence/drizzle/repositories/task.repository';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { agentOn } from './support/agent';
import { openApp, served, TEST_USER_HEADER } from './support/app';
import { bodyOf } from './support/body';
import * as schema from './support/schema';
import { createTeam } from './support/team';

let app: INestApplication;
let db: DrizzleDatabase;
let team: Awaited<ReturnType<typeof createTeam>>;
let agentId: string;

const post = (path: string, body: object) =>
  served(app)
    .post(`/api/teams/${team.teamId.value}/chats${path}`)
    .set(TEST_USER_HEADER, team.owner.value)
    .send(body);

const started = async (): Promise<string> =>
  bodyOf<{ readonly id: string }>(
    await post('', {
      agentId,
      harness: 'claude-code',
      body: 'Plan the retries.',
    }).expect(201),
  ).id;

beforeAll(async () => {
  app = await openApp();
  db = app.get(DRIZZLE);
  team = await createTeam(
    db,
    app.get(DrizzleTaskRepository),
    `chat-choices-${randomUUID().slice(0, 8)}`,
  );
  agentId = await agentOn(app, team.teamId.value, team.owner.value);
});

afterAll(async () => {
  await app.close();
});

describe('choosing the agent’s model and effort in a chat', () => {
  it('starts no chat without an agent, or with one that the team does not have', async () => {
    const asked = { harness: 'claude-code', body: 'Plan the retries.' };

    await post('', asked).expect(400);
    await post('', { ...asked, agentId: ' ' }).expect(400);
    await post('', { ...asked, agentId: randomUUID() }).expect(404);
  });

  it('rejects a model that is empty or not text', async () => {
    await post('', {
      agentId,
      harness: 'claude-code',
      model: '',
      body: 'Plan the retries.',
    }).expect(422);
    await post('', {
      agentId,
      harness: 'claude-code',
      model: 5,
      body: 'Plan the retries.',
    }).expect(400);
  });

  it('answers, in a chat from before every chat had an agent, with the model and effort a message picks, and rejects an empty or unknown one', async () => {
    const chatId = await started();
    await db
      .update(schema.chat)
      .set({ agentId: null })
      .where(eq(schema.chat.id, chatId));

    await post(`/${chatId}/messages`, { body: 'Again.', model: '' }).expect(
      422,
    );
    await post(`/${chatId}/messages`, {
      body: 'Again.',
      effort: 'enormous',
    }).expect(422);
    await post(`/${chatId}/messages`, { body: 'Again.', effort: 3 }).expect(
      400,
    );
    await post(`/${chatId}/messages`, {
      body: 'Think harder.',
      model: 'opus',
      effort: 'high',
    }).expect(204);

    const read = bodyOf<{ model: string | null; effort: string | null }>(
      await served(app)
        .get(`/api/teams/${team.teamId.value}/chats/${chatId}`)
        .set(TEST_USER_HEADER, team.owner.value)
        .expect(200),
    );

    expect(read).toMatchObject({ model: 'opus', effort: 'high' });
  });
});
