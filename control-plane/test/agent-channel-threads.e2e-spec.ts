import { createHmac, randomUUID } from 'node:crypto';

import type { INestApplication } from '@nestjs/common';
import type { DrizzleDatabase } from '@platform/persistence/drizzle/drizzle.client';
import { DRIZZLE } from '@platform/persistence/drizzle/drizzle.constants';
import { firstOf } from '@shared-kernel/domain/item-at';
import { and, asc, eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { openApp, served, TEST_USER_HEADER } from './support/app';
import { bodyOf } from './support/body';
import { eventually } from './support/eventually';
import * as schema from './support/schema';
import { seatTeam } from './support/team';

const SECRET = 'e2e-channel-secret';

const place = [{ kind: 'forum.thread', value: `\${{ body.thread }}` }];

// A channel that nobody at Spotlight knows of, defined by its team like any other integration.
const FORUM = {
  integration: 'forum',
  name: 'Forum',
  webhook: {
    verify: {
      hmac: {
        algorithm: 'sha256',
        secret: 'secret.FORUM_SECRET',
        header: 'x-forum-signature',
      },
    },
    delivery: `\${{ body.id }}`,
    events: [
      {
        when: `\${{ body.type == "mention" }}`,
        raise: {
          happening: 'forum.mention',
          label: 'Mentioned',
          summary: 'Mentioned Spotlight in the forum.',
          message: `\${{ body.text }}`,
          author: { email: `\${{ body.email }}` },
          opens: { chat: { by: { email: `\${{ body.email }}` } } },
          marks: place,
        },
      },
      {
        when: `\${{ body.type == "reply" }}`,
        raise: {
          happening: 'forum.reply',
          label: 'Replied',
          summary: 'Replied in the forum.',
          message: `\${{ body.text }}`,
          author: { email: `\${{ body.email }}` },
          answers: true,
          continuesChat: `\${{ true }}`,
          marks: place,
        },
      },
    ],
  },
};

describe('agents in a channel that a team connected itself (e2e)', () => {
  const team = `forum-${randomUUID().slice(0, 8)}`;
  let app: INestApplication;
  let db: DrizzleDatabase;
  let seat: Awaited<ReturnType<typeof seatTeam>>;
  let member: string;
  let juno: string;
  let milo: string;

  const added = async (name: string): Promise<string> =>
    bodyOf<{ readonly id: string }>(
      await served(app)
        .post(`/api/teams/${team}/agents`)
        .set(TEST_USER_HEADER, seat.member)
        .send({ name })
        .expect(201),
    ).id;

  const defined = (path: string, body: object) =>
    served(app)
      .post(`/api/v1/resources/${path}`)
      .set(TEST_USER_HEADER, seat.owner)
      .set('Idempotency-Key', randomUUID())
      .send(body)
      .expect(201);

  const said = async (
    type: 'mention' | 'reply',
    thread: string,
    text: string,
    { id = randomUUID(), email = member } = {},
  ) => {
    const body = JSON.stringify({ id, type, thread, text, email });

    await served(app)
      .post(`/api/webhooks/w/${team}/t/team/forum`)
      .set('content-type', 'application/json')
      .set(
        'x-forum-signature',
        createHmac('sha256', SECRET).update(body).digest('hex'),
      )
      .send(body)
      .expect(204);
  };

  // What each agent heard in a thread, by the agent.
  const heardIn = async (thread: string) => {
    const rows = await db
      .select({
        agentId: schema.chat.agentId,
        scope: schema.chat.scope,
        body: schema.chatMessage.body,
      })
      .from(schema.chatMark)
      .innerJoin(schema.chat, eq(schema.chat.id, schema.chatMark.chatId))
      .innerJoin(
        schema.chatMessage,
        eq(schema.chatMessage.chatId, schema.chat.id),
      )
      .where(
        and(
          eq(schema.chatMark.kind, 'forum.thread'),
          eq(schema.chatMark.value, thread),
        ),
      )
      .orderBy(asc(schema.chatMessage.position));

    expect(rows.every((each) => each.scope === 'thread')).toBe(true);

    const of = (agentId: string) =>
      rows.filter((each) => each.agentId === agentId).map((each) => each.body);

    return { juno: of(juno), milo: of(milo), all: rows };
  };

  const heard = (thread: string, messages: number) =>
    eventually(async () => {
      const found = await heardIn(thread);

      return found.all.length >= messages && found;
    });

  beforeAll(async () => {
    app = await openApp();
    db = app.get<DrizzleDatabase>(DRIZZLE);
    seat = await seatTeam(db, team);
    member =
      firstOf(
        await db
          .select({ email: schema.user.email })
          .from(schema.user)
          .where(eq(schema.user.id, seat.member)),
      )?.email ?? '';
    juno = await added('Juno');
    milo = await added('Milo');
    await defined(`workspaces/${team}/secrets`, {
      name: 'FORUM_SECRET',
      valueWo: SECRET,
      valueWoVersion: 1,
      bindings: [],
    });
    await defined(`teams/${team}/integrations`, FORUM);
  });

  afterAll(async () => {
    await app.close();
  });

  it('asks the oldest agent when nobody is tagged, and goes on with it', async () => {
    const thread = randomUUID();

    await said('mention', thread, 'why do retries fail?');
    await heard(thread, 1);
    await said('reply', thread, 'and on Sundays?');

    const { juno: toJuno, milo: toMilo } = await heard(thread, 2);

    expect(toJuno[0]).toContain('why do retries fail?');
    expect(toJuno).toHaveLength(2);
    expect(toMilo).toEqual([]);
  });

  it('asks the agent that is tagged, and another one that is tagged later', async () => {
    const thread = randomUUID();

    await said('mention', thread, 'ask Milo why retries fail');
    expect((await heard(thread, 1)).juno).toEqual([]);

    await said('reply', thread, '@Juno is Milo right?');

    const { juno: toJuno, milo: toMilo } = await heard(thread, 2);

    expect(toMilo).toHaveLength(1);
    expect(toJuno).toHaveLength(1);
    expect(toJuno[0]).toContain('is Milo right?');
  });

  it('asks each of two tagged agents once, also when the message comes twice', async () => {
    const thread = randomUUID();
    const id = randomUUID();

    await said('mention', thread, '@Milo and @Juno: which test?', { id });
    await heard(thread, 2);
    await said('mention', thread, '@Milo and @Juno: which test?', { id });
    // Whatever the repeated message starts is there by the time a later one is.
    await said('reply', thread, '@Juno thanks');

    const { juno: toJuno, milo: toMilo } = await heard(thread, 3);

    expect(toMilo).toHaveLength(1);
    expect(toJuno).toHaveLength(2);
  });

  it('does not ask an agent for somebody outside its team', async () => {
    const thread = randomUUID();

    await said('mention', thread, '@Juno why?', { email: 'eve@example.com' });
    await said('mention', `${thread}-after`, '@Juno why?');
    await heard(`${thread}-after`, 1);

    expect((await heardIn(thread)).all).toEqual([]);
  });
});
