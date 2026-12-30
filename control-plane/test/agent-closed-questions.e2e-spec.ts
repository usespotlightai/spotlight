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
import { SpeakingAgent } from '@work/domain/value-objects/speaking-agent.vo';
import { TaskNoteBody } from '@work/domain/value-objects/task-note-body.vo';
import { TaskRank } from '@work/domain/value-objects/task-rank.vo';
import { TaskTitle } from '@work/domain/value-objects/task-title.vo';
import { Voice } from '@work/domain/value-objects/voice.vo';
import { DrizzleTaskRepository } from '@work/infrastructure/persistence/drizzle/repositories/task.repository';
import { asc, eq } from 'drizzle-orm';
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

// A task that Juno started, and that asks something.
const asked = async (title: string): Promise<string> => {
  const task = Task.add({
    line: team.line,
    at: team.stationId,
    title: TaskTitle.of(title),
    rank: TaskRank.of(randomUUID().replaceAll('-', '')),
    startedByAgent: AgentStart.onItsOwn(juno),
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
});
