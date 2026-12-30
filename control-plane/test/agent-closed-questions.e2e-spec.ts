import { randomUUID } from 'node:crypto';

import type { INestApplication } from '@nestjs/common';
import type { DrizzleDatabase } from '@platform/persistence/drizzle/drizzle.client';
import { DRIZZLE } from '@platform/persistence/drizzle/drizzle.constants';
import { present } from '@shared-kernel/domain/present.fake-spec';
import { AgentId } from '@shared-kernel/domain/value-objects/agent-id.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { Task } from '@work/domain/aggregates/task.aggregate';
import {
  CHAT_REPOSITORY,
  type ChatRepository,
} from '@work/domain/repositories/chat.repository';
import { AgentStart } from '@work/domain/value-objects/agent-start.vo';
import { ChatId } from '@work/domain/value-objects/chat-id.vo';
import { MessagePosition } from '@work/domain/value-objects/message-position.vo';
import { ProposalOrigin } from '@work/domain/value-objects/proposal-origin.vo';
import { SpeakingAgent } from '@work/domain/value-objects/speaking-agent.vo';
import { TaskNoteBody } from '@work/domain/value-objects/task-note-body.vo';
import { TaskRank } from '@work/domain/value-objects/task-rank.vo';
import { TaskTitle } from '@work/domain/value-objects/task-title.vo';
import { Voice } from '@work/domain/value-objects/voice.vo';
import { DrizzleTaskRepository } from '@work/infrastructure/persistence/drizzle/repositories/task.repository';
import { and, asc, eq, isNotNull } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { openApp, served, TEST_USER_HEADER } from './support/app';
import { bodyOf } from './support/body';
import { eventually } from './support/eventually';
import * as schema from './support/schema';
import { createTeam } from './support/team';

let app: INestApplication;
let db: DrizzleDatabase;
let team: Awaited<ReturnType<typeof createTeam>>;
let juno: SpeakingAgent;

const chats = () => app.get<ChatRepository>(CHAT_REPOSITORY, { strict: false });

const asOwner = (method: 'post' | 'delete', path: string, body?: object) =>
  served(app)
    [method](`/api/teams/${team.teamId.value}/${path}`)
    .set(TEST_USER_HEADER, team.owner.value)
    .send(body);

const asking = (task: Task): Task =>
  task.askedAbout(
    {
      line: team.line,
      body: TaskNoteBody.of('Which table?'),
      at: new Date(),
      voice: Voice.station(),
    },
    null,
  );

// Somebody planned the task in a chat that is gone, and that can have been private. So its questions go to the main chat.
const plannedInAChat = () =>
  ProposalOrigin.inChat({
    chatId: ChatId.of(randomUUID()),
    position: MessagePosition.of(0),
  });

// A task that Juno started, and that asks something.
const asked = async (
  title: string,
  proposedIn: ProposalOrigin | null = plannedInAChat(),
): Promise<string> => {
  const task = Task.add({
    line: team.line,
    at: team.stationId,
    title: TaskTitle.of(title),
    rank: TaskRank.of(randomUUID().replaceAll('-', '')),
    startedByAgent: AgentStart.onItsOwn(juno),
    proposedIn,
    now: new Date(),
    newId: () => randomUUID(),
  });

  await app.get(DrizzleTaskRepository).add(asking(task));

  return task.id.value;
};

const answered = (taskId: string) =>
  asOwner('post', `tasks/${taskId}/messages`, { body: 'Users.' }).expect(200);

// What Juno wakes up for, in the order in which it waits.
const wakeUps = async () => {
  const rows = await db
    .select({
      state: schema.wakeUp.state,
      subject: schema.wakeUpCause.subject,
    })
    .from(schema.wakeUp)
    .innerJoin(
      schema.wakeUpCause,
      eq(schema.wakeUpCause.wakeUpId, schema.wakeUp.id),
    )
    .where(eq(schema.wakeUp.agentId, juno.id.value))
    .orderBy(asc(schema.wakeUp.requestedAt), asc(schema.wakeUpCause.position));

  return rows.map(({ state, subject }) => `${subject}: ${state}`);
};

const comesTo = async (expected: readonly string[]): Promise<void> => {
  await eventually(
    async () => (await wakeUps()).join() === expected.join(),
  ).catch(async () => {
    expect(await wakeUps()).toEqual(expected);
  });
};

const reserved = async (): Promise<number> =>
  (
    await db
      .select()
      .from(schema.agentCharge)
      .where(eq(schema.agentCharge.agentId, juno.id.value))
  ).length;

const waitInChat = async (): Promise<number> => {
  const chat = present(await chats().mainOf(AgentId.of(juno.id.value)));

  return chat.unacknowledged.filter((each) => each.wakeUp !== null).length;
};

const openThreads = async (): Promise<number> =>
  (
    await db
      .select({ question: schema.chat.question, at: schema.chat.resolvedAt })
      .from(schema.chat)
      .where(eq(schema.chat.agentId, juno.id.value))
  ).filter(({ question, at }) => question !== null && at === null).length;

const threads = async (): Promise<number> =>
  (
    await db
      .select({ scope: schema.chat.scope })
      .from(schema.chat)
      .where(eq(schema.chat.agentId, juno.id.value))
  ).filter(({ scope }) => scope === 'thread').length;

beforeAll(async () => {
  app = await openApp();
  db = app.get(DRIZZLE);
}, 60_000);

afterAll(async () => {
  await app.close();
});

beforeEach(async () => {
  team = await createTeam(
    db,
    app.get(DrizzleTaskRepository),
    `closed-${randomUUID().slice(0, 8)}`,
  );
  juno = SpeakingAgent.of({
    id: bodyOf<{ id: string }>(
      await asOwner('post', 'agents', { name: 'Juno' }).expect(201),
    ).id,
    name: 'Juno',
  });

  // No runner is there, so nothing in the team chat gets a run, and all that wakes it waits.
  await eventually(() => chats().mainOf(AgentId.of(juno.id.value)));
});

describe('a question that is closed before its agent woke up for it (e2e)', () => {
  it('wakes the agent no more, costs nothing, and leaves the chat', async () => {
    const task = await asked('first');

    await comesTo(['first: admitted']);
    await eventually(async () => (await waitInChat()) === 1);
    expect(await reserved()).toBe(1);

    await answered(task);

    await comesTo([]);
    await eventually(async () => (await reserved()) === 0);
    await eventually(async () => (await waitInChat()) === 0);

    // A new question of the same task wakes it as before.
    const tasks = app.get(DrizzleTaskRepository);

    await tasks.save(asking(present(await tasks.find(TaskId.of(task)))));
    await comesTo(['first: admitted']);
  });

  it('leaves what else the agent wakes up for in its order, and lets the next one go', async () => {
    const first = await asked('first');

    await comesTo(['first: admitted']);

    const second = await asked('second');

    await comesTo(['first: admitted', 'second: waiting']);

    const third = await asked('third');

    await comesTo(['first: admitted', 'second: waiting', 'third: waiting']);
    await asked('fourth');
    await comesTo([
      'first: admitted',
      'second: waiting',
      'third: waiting',
      'fourth: waiting',
    ]);

    await answered(second);
    await comesTo(['first: admitted', 'third: waiting', 'fourth: waiting']);
    await asked('fifth');
    await comesTo([
      'first: admitted',
      'third: waiting',
      'fourth: waiting',
      'fifth: waiting',
    ]);

    await asOwner('delete', `tasks/${third}`).expect(204);
    await comesTo(['first: admitted', 'fourth: waiting', 'fifth: waiting']);
    await answered(first);
    await comesTo(['fourth: admitted', 'fifth: admitted']);
    await eventually(async () => (await reserved()) === 1);
  });

  it('waits behind no other in a thread of its own, up to three at once, and lets the next one go when it is closed', async () => {
    const first = await asked('first', null);

    await comesTo(['first: admitted']);

    for (const title of ['second', 'third', 'fourth', 'fifth']) {
      await asked(title, null);
      await eventually(async () => (await wakeUps()).join().includes(title));
    }

    await comesTo([
      'first: admitted',
      'second: admitted',
      'third: admitted',
      'fourth: waiting',
      'fifth: waiting',
    ]);
    expect(await waitInChat()).toBe(0);
    expect(await reserved()).toBe(3);

    await answered(first);
    await comesTo([
      'second: admitted',
      'third: admitted',
      'fourth: admitted',
      'fifth: waiting',
    ]);
    await eventually(async () => (await reserved()) === 3);

    // The thread of the first one is over with it.
    await eventually(async () => (await openThreads()) === 3);
  });

  it.each(['a private chat without an agent', 'a chat that is gone'])(
    'gets no thread when somebody planned its task in %s, and waits in the main chat',
    async (where) => {
      const origin = plannedInAChat();

      if (where === 'a private chat without an agent') {
        await db.insert(schema.chat).values({
          id: origin.chatId.value,
          workspaceId: team.workspaceId.value,
          teamId: team.teamId.value,
          startedById: team.owner.value,
          title: 'A plan',
          harness: 'claude-code',
        });
      }

      await asked('first', origin);
      await comesTo(['first: admitted']);
      await eventually(async () => (await waitInChat()) === 1);

      expect(await threads()).toBe(0);

      // One that nobody planned gets a thread.
      await asked('second', null);
      await eventually(async () => (await threads()) === 1);
    },
  );

  it('shows a thread in the list only once a person wrote in it, across pages too', async () => {
    const mine = async () =>
      (
        await db
          .select({ id: schema.chat.id, title: schema.chat.title })
          .from(schema.chat)
          .where(
            and(
              eq(schema.chat.agentId, juno.id.value),
              isNotNull(schema.chat.question),
            ),
          )
          .orderBy(asc(schema.chat.createdAt))
      ).map(({ id }) => id);
    const page = async (query: { limit?: number; before?: string } = {}) =>
      bodyOf<{
        items: { id: string; unread: boolean }[];
        next: string | null;
      }>(
        await served(app)
          .get(
            `/api/teams/${team.teamId.value}/chats/main/${juno.id.value}/threads`,
          )
          .query(query)
          .set(TEST_USER_HEADER, team.owner.value)
          .expect(200),
      );
    const listed = async () => (await page()).items.map(({ id }) => id);
    const writes = (id: string) =>
      asOwner('post', `chats/${id}/messages`, { body: 'What is this?' }).expect(
        204,
      );

    for (let nth = 1; nth <= 20; nth += 1) {
      const task = await asked(`question ${nth}`, null);

      await eventually(async () => (await mine()).length === nth);
      await answered(task);
      await eventually(async () => (await openThreads()) === 0);
    }

    const all = await mine();
    const [first, second, third] = [all[3], all[11], all[17]].map(present);

    expect(await page()).toEqual({ items: [], next: null });

    await writes(present(second));
    expect(await listed()).toEqual([second]);

    await writes(present(first));
    await writes(present(third));

    const pages: string[][] = [];
    let before: string | undefined;

    do {
      const { items, next } = await page({ limit: 2, before });

      pages.push(items.map(({ id }) => id));
      before = next ?? undefined;
    } while (before !== undefined && pages.length < 5);

    expect(pages).toEqual([[third, first], [second]]);
  });
});
