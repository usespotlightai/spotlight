import { randomUUID } from 'node:crypto';

import { AgentsUpkeep } from '@agents/application/services/agents-upkeep.service';
import type { INestApplication } from '@nestjs/common';
import type { DrizzleDatabase } from '@platform/persistence/drizzle/drizzle.client';
import { DRIZZLE } from '@platform/persistence/drizzle/drizzle.constants';
import { present } from '@shared-kernel/domain/present.fake-spec';
import { AgentId } from '@shared-kernel/domain/value-objects/agent-id.vo';
import { HarnessId } from '@shared-kernel/domain/value-objects/harness-id.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { StationKey } from '@shared-kernel/domain/value-objects/station-key.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { RunTraces } from '@work/application/services/run-traces.service';
import { TaskQuestions } from '@work/application/services/task-questions.service';
import { actingAs } from '@work/domain/aggregates/delivery-tasks.fake-spec';
import { Task } from '@work/domain/aggregates/task.aggregate';
import { AgentStart } from '@work/domain/value-objects/agent-start.vo';
import { ChatMessageBody } from '@work/domain/value-objects/chat-message-body.vo';
import { deliveryLineOf } from '@work/domain/value-objects/line-map.fake-spec';
import type { LineMap } from '@work/domain/value-objects/line-map.vo';
import { SpeakingAgent } from '@work/domain/value-objects/speaking-agent.vo';
import { TaskNoteBody } from '@work/domain/value-objects/task-note-body.vo';
import { TaskRank } from '@work/domain/value-objects/task-rank.vo';
import { TaskTitle } from '@work/domain/value-objects/task-title.vo';
import { TeamMembers } from '@work/domain/value-objects/team-members.vo';
import { Voice } from '@work/domain/value-objects/voice.vo';
import { DrizzleChatRepository } from '@work/infrastructure/persistence/drizzle/repositories/chat.repository';
import { DrizzleTaskRepository } from '@work/infrastructure/persistence/drizzle/repositories/task.repository';
import { asc, eq, ne, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { openApp, served, TEST_USER_HEADER } from './support/app';
import { bodyOf } from './support/body';
import { eventually } from './support/eventually';
import { deleteRunnersOf } from './support/runners';
import * as schema from './support/schema';
import { insertStations } from './support/stations';
import { createTeam } from './support/team';

const HOST = `host-late-${randomUUID().slice(0, 8)}`;
const IMAGE = 'ghcr.io/acme/runner:main';
const POOL_TOKEN = `${'q'.repeat(8)}${randomUUID().replaceAll('-', '')}`;
const MINUTE = 60_000;

let app: INestApplication;
let db: DrizzleDatabase;
let team: Awaited<ReturnType<typeof createTeam>>;
let line: LineMap;

const asOwner = (path: string, body: object) =>
  served(app)
    .post(`/api/teams/${team.teamId.value}/${path}`)
    .set(TEST_USER_HEADER, team.owner.value)
    .send(body);

interface Work {
  readonly runId: string;
  readonly finishes: (
    outcome?: 'ended' | 'stopped',
    sessionId?: string | null,
  ) => Promise<unknown>;
  readonly fails: () => Promise<unknown>;
  // As `spotlight tools call` does.
  readonly uses: (
    tool: string,
    input: object,
  ) => Promise<{ readonly status: number }>;
}

// A runner takes the next run and starts it.
const taken = async (): Promise<Work> => {
  const assignment = await eventually(async () => {
    await db
      .update(schema.sandbox)
      .set({ state: 'gone', goneAt: new Date() })
      .where(ne(schema.sandbox.state, 'gone'));
    await served(app)
      .put(`/api/hosts/${HOST}`)
      .set('Authorization', `Bearer ${POOL_TOKEN}`)
      .send({
        bootId: 'boot_1',
        name: 'build-box',
        release: '0.1.0',
        containerRuntime: 'docker',
        capacity: 4,
        running: [],
        images: [
          {
            image: IMAGE,
            isDefault: true,
            harnesses: [{ id: 'claude-code', models: [] }],
          },
        ],
      })
      .expect(200);

    const answer = await served(app)
      .post('/api/hosts/claim')
      .set('Authorization', `Bearer ${POOL_TOKEN}`)
      .send({ host: HOST, image: IMAGE });

    return answer.status === 200
      ? bodyOf<{ token: string; work: { run: { id: string } } }>(answer)
      : null;
  });
  const runId = assignment.work.run.id;
  const runner = (path: string, body: object) =>
    served(app)
      .post(`/api/runs/${runId}/${path}`)
      .set('Authorization', `Bearer ${assignment.token}`)
      .send(body);

  await runner('image', {
    image: `ghcr.io/acme/runner@sha256:${'a'.repeat(64)}`,
  }).expect(204);

  return {
    runId,
    finishes: (outcome = 'ended', sessionId = 'session_1') =>
      runner('completion', {
        exitCode: outcome === 'ended' ? 0 : 143,
        outcome,
        ...(sessionId === null ? {} : { sessionId }),
      }).expect(204),
    fails: () =>
      runner('completion', { exitCode: 1, outcome: 'failed' }).expect(204),
    uses: (tool, input) => runner(`tools/${tool}`, input),
  };
};

const runOf = async (runId: string) =>
  present(
    (await db.select().from(schema.run).where(eq(schema.run.id, runId)))[0],
  );

const wakeUpFor = async (agent: string) =>
  eventually(
    async () =>
      (
        await db
          .select()
          .from(schema.wakeUp)
          .where(eq(schema.wakeUp.agentId, agent))
      )[0] ?? null,
  );

// Its main chat first, and then its threads for questions.
const chatsOf = (agent: string) =>
  db
    .select()
    .from(schema.chat)
    .where(eq(schema.chat.agentId, agent))
    .orderBy(
      sql`${schema.chat.question} is not null`,
      asc(schema.chat.createdAt),
    );

// Where it works on its question last. Its main chat before it had one.
const chatOf = async (agent: string) => {
  const chats = await chatsOf(agent);

  return present(chats[chats.length - 1]);
};

const messagesOf = async (agent: string, chatId?: string) =>
  db
    .select()
    .from(schema.chatMessage)
    .where(eq(schema.chatMessage.chatId, chatId ?? (await chatOf(agent)).id))
    .orderBy(asc(schema.chatMessage.position));

// Juno started the task, so its question goes to Juno first.
const asked = async (
  name: string,
  from: {
    readonly beforeItAsks?: (agent: string) => Promise<unknown>;
  } = {},
): Promise<{ readonly agent: string; readonly task: Task }> => {
  const agent = bodyOf<{ id: string }>(
    await asOwner('agents', { name }).expect(201),
  ).id;

  // It introduces itself in its main chat first.
  await (await taken()).finishes();
  await eventually(async () => (await chatOf(agent)).currentRunId === null);

  await from.beforeItAsks?.(agent);

  const task = Task.add({
    line,
    at: present(line.stationKeyed(StationKey.of('implementation'))).id,
    title: TaskTitle.of('Fix the login'),
    rank: TaskRank.of('i'),
    startedByAgent: AgentStart.onItsOwn(SpeakingAgent.of({ id: agent, name })),
    now: new Date(),
    newId: () => randomUUID(),
  }).askedAbout(
    {
      line,
      body: TaskNoteBody.of('Which table?'),
      at: new Date(),
      voice: Voice.station(),
    },
    null,
  );

  await app.get(DrizzleTaskRepository).add(task);

  return { agent, task };
};

const looksIn = (minutes: number): Promise<void> => {
  const upkeep = app.get(AgentsUpkeep, { strict: false });

  return new AgentsUpkeep(
    upkeep['wakeUps'],
    upkeep['spends'],
    upkeep['ceiling'],
    upkeep['charges'],
    upkeep['runs'],
    {
      now: () => new Date(Date.now() + minutes * MINUTE),
      sleep: async () => {},
    },
    upkeep['questions'],
  ).processDue();
};

beforeAll(async () => {
  app = await openApp();
  db = app.get(DRIZZLE);
  team = await createTeam(
    db,
    app.get(DrizzleTaskRepository),
    `late-${randomUUID().slice(0, 8)}`,
  );
  line = deliveryLineOf({
    workspaceId: team.workspaceId,
    teamId: team.teamId,
    harness: HarnessId.of('dev'),
    newId: () => randomUUID(),
  });
  await db.insert(schema.line).values({
    id: line.id.value,
    workspaceId: line.workspaceId.value,
    teamId: line.teamId.value,
    key: line.key.value,
    name: line.name.value,
  });
  await insertStations(
    db,
    line.stations.map((each) => ({
      id: each.id.value,
      workspaceId: line.workspaceId.value,
      lineId: line.id.value,
      key: each.key.value,
      name: each.name.value,
      position: each.position,
      kind: each.kind,
    })),
  );
  await served(app)
    .post(`/api/v1/resources/workspaces/${team.workspaceId.value}/runner-pools`)
    .set(TEST_USER_HEADER, team.owner.value)
    .set('Idempotency-Key', randomUUID())
    .send({ key: 'hosts', labels: ['linux'], token: POOL_TOKEN })
    .expect(201);
}, 60_000);

afterAll(async () => {
  await deleteRunnersOf(db, team.workspaceId.value);
  await app.close();
});

const firstResponderOf = async (task: Task) =>
  present(await app.get(DrizzleTaskRepository).find(task.id)).firstResponder;

const runsOf = (chatId: string) =>
  db.select().from(schema.dispatch).where(eq(schema.dispatch.chatId, chatId));

const endsLate = async (agent: string, task: Task): Promise<void> => {
  await eventually(async () => (await firstResponderOf(task)) === null);
  await eventually(async () => (await chatOf(agent)).currentRunId === null);

  const messages = await messagesOf(agent);

  expect(messages.map(({ kind }) => kind)).not.toContain('failed');
  expect(messages.flatMap(({ wakeUp }) => wakeUp?.tookTooLong ?? [])).toEqual([
    true,
  ]);
  expect(
    messages.filter(({ kind }) => kind === 'noted').map(({ body }) => body),
  ).toEqual([expect.stringContaining(task.id.value)]);
  expect((await wakeUpFor(agent)).state).toBe('cancelled');
};

describe('a question of a task that its agent does not answer in time', () => {
  it('goes to people after 10 minutes: the run is stopped, costs once, and no other one follows', async () => {
    const { agent, task } = await asked('Juno');
    const work = await taken();

    await looksIn(9);
    expect((await runOf(work.runId)).stopRequestedAt).toBeNull();
    expect(await firstResponderOf(task)).not.toBeNull();

    const { id: chatId } = await chatOf(agent);
    const before = (await runsOf(chatId)).length;

    await looksIn(11);
    await looksIn(11);

    // People have it at once, also while its runner still stops the run.
    await eventually(async () => (await firstResponderOf(task)) === null);
    expect((await runOf(work.runId)).stopRequestedAt).not.toBeNull();

    await work.finishes('stopped');
    await endsLate(agent, task);

    const charges = await eventually(async () => {
      const all = await db
        .select()
        .from(schema.agentCharge)
        .where(eq(schema.agentCharge.agentId, agent));

      return all.length > 0 ? all : null;
    });

    expect(charges).toHaveLength(1);
    expect(await runsOf(chatId)).toHaveLength(before);
    await endsLate(agent, task);
  }, 60_000);

  it('leaves nobody without an answer who wrote in the chat meanwhile, also when the run ends without a session', async () => {
    const { agent, task } = await asked('Pia');
    const work = await taken();
    const { id: chatId } = await chatOf(agent);

    await asOwner(`chats/${chatId}/messages`, {
      body: 'How is it going?',
    }).expect(204);
    await looksIn(11);
    await eventually(async () => (await firstResponderOf(task)) === null);
    await work.finishes('stopped', null);

    // It takes up what the person wrote, and nothing else.
    const next = await taken();
    const written = (await messagesOf(agent)).filter(
      ({ kind }) => kind === 'message',
    );

    expect(next.runId).not.toBe(work.runId);
    expect((await chatOf(agent)).currentRunId).toBe(next.runId);
    expect(written.map((each) => each.acknowledgedByRunId)).toEqual([
      next.runId,
    ]);

    await next.finishes();
    await endsLate(agent, task);
  }, 60_000);

  it('stays with the agent when the run left something behind', async () => {
    const { agent, task } = await asked('Milo');
    const work = await taken();

    await app
      .get(RunTraces, { strict: false })
      .mark(RunId.of(work.runId), 'push');
    await looksIn(14);

    expect((await runOf(work.runId)).stopRequestedAt).toBeNull();
    expect(await firstResponderOf(task)).not.toBeNull();
    expect((await wakeUpFor(agent)).state).toBe('started');
    await work.finishes();
  }, 60_000);

  it('goes to people when no runner took the run for 15 minutes, and costs nothing', async () => {
    const { agent, task } = await asked('Scout');

    await eventually(async () => (await wakeUpFor(agent)).runId !== null);

    const { id: chatId } = await chatOf(agent);
    const before = (await runsOf(chatId)).map((each) => each.id);
    await looksIn(14);
    expect((await wakeUpFor(agent)).state).toBe('started');

    await looksIn(16);
    await endsLate(agent, task);

    const { runId } = await wakeUpFor(agent);

    expect((await runOf(present(runId))).state).toBe('cancelled');
    expect(
      await eventually(async () => {
        const all = await db
          .select()
          .from(schema.agentCharge)
          .where(eq(schema.agentCharge.agentId, agent));

        return all.every((each) => each.dollars === 0) ? 'nothing' : null;
      }),
    ).toBe('nothing');

    // Its chat does not order another one either.
    expect((await runsOf(chatId)).map((each) => each.id).sort()).toEqual(
      before.sort(),
    );
  }, 60_000);
});

const wakeUpsOf = (agent: string) =>
  db
    .select()
    .from(schema.wakeUp)
    .where(eq(schema.wakeUp.agentId, agent))
    .orderBy(asc(schema.wakeUp.requestedAt));

const readBy = async (agent: string): Promise<string[]> => {
  const all = [];

  for (const { id } of await chatsOf(agent)) {
    all.push(...(await messagesOf(agent, id)));
  }

  return all.flatMap(
    ({ wakeUp }) =>
      wakeUp?.causes.flatMap(({ instruction }) => instruction ?? []) ?? [],
  );
};

describe('a question of a task whose run fails', () => {
  it('goes to the agent once more, and to people when that run fails too', async () => {
    const { agent, task } = await asked('Nova');

    await (await taken()).fails();

    const second = await taken();

    expect(await firstResponderOf(task)).not.toBeNull();
    expect((await wakeUpsOf(agent)).map(({ state }) => state)).toEqual([
      'ended',
      'started',
    ]);

    const [first, again] = await readBy(agent);

    expect(first).not.toContain('second run');
    expect(again).toContain('This is your second run for this question');

    await second.fails();
    await eventually(async () => (await firstResponderOf(task)) === null);
    await eventually(async () => (await chatOf(agent)).currentRunId === null);
    await looksIn(0);
    // Agents hears of the end by itself.
    await eventually(async () =>
      (await wakeUpsOf(agent)).every(({ state }) => state === 'ended'),
    );

    // Its greeting, and two runs for the question, each in a thread that knows nothing of the other.
    const chats = await chatsOf(agent);

    expect(chats.map(({ question }) => question)).toEqual([
      null,
      `${task.id.value}:0`,
      `${task.id.value}:0`,
    ]);

    for (const { id } of chats) {
      expect(await runsOf(id)).toHaveLength(1);
    }

    expect((await wakeUpsOf(agent)).map(({ state }) => state)).toEqual([
      'ended',
      'ended',
    ]);

    const charges = await db
      .select()
      .from(schema.agentCharge)
      .where(eq(schema.agentCharge.agentId, agent));

    expect(charges).toHaveLength(2);
    expect(
      await eventually(async () => {
        const actions = await db
          .select()
          .from(schema.taskAction)
          .where(eq(schema.taskAction.taskId, task.id.value));

        return (
          actions
            .flatMap(({ questionHandlings }) => questionHandlings)
            .find((each) => each.leftAt !== null)?.leftBecause ?? null
        );
      }),
    ).toBe('run-failed');

    // People find the second one.
    expect((await threadOnTask(task))?.chatId).toBe((await chatOf(agent)).id);
  }, 60_000);

  it('goes to people at once when the run left something behind', async () => {
    const { agent, task } = await asked('Otis');
    const work = await taken();

    await app
      .get(RunTraces, { strict: false })
      .mark(RunId.of(work.runId), 'push');
    await work.fails();
    await eventually(async () => (await firstResponderOf(task)) === null);

    expect(await wakeUpsOf(agent)).toHaveLength(1);
  }, 60_000);

  it('goes to people at once when the agent takes the task over after a tag, and then says nothing', async () => {
    const { agent, task } = await asked('Remy');

    await (await taken()).finishes();
    await eventually(async () => (await firstResponderOf(task)) === null);
    await eventually(async () => (await chatOf(agent)).currentRunId === null);

    const tasks = app.get(DrizzleTaskRepository);
    const owner = team.owner;

    await tasks.save(
      present(await tasks.find(task.id)).tagAgents(
        [SpeakingAgent.of({ id: agent, name: 'Remy' })],
        {
          line,
          body: TaskNoteBody.of('Remy, please take it.'),
          at: new Date(),
          voice: Voice.person(owner),
        },
        actingAs(owner),
        TeamMembers.of([owner]),
      ),
    );

    const work = await taken();

    await app
      .get(TaskQuestions, { strict: false })
      .answer(
        AgentId.of(agent),
        task.id,
        'I take it.',
        'take-over',
        RunId.of(work.runId),
        present(
          await app
            .get(DrizzleChatRepository, { strict: false })
            .mainOf(AgentId.of(agent)),
        ),
      );
    expect(await firstResponderOf(task)).not.toBeNull();

    await work.finishes();
    await eventually(async () => (await firstResponderOf(task)) === null);

    // The question, and the tag.
    expect(await wakeUpsOf(agent)).toHaveLength(2);
  }, 60_000);
});

const asOwnerReads = <Body>(path: string): Promise<Body> =>
  served(app)
    .get(`/api/${path}`)
    .set(TEST_USER_HEADER, team.owner.value)
    .expect(200)
    .then((answer) => bodyOf<Body>(answer));

interface AskedNote {
  readonly agentThread: {
    readonly chatId: string;
    readonly agentId: string;
  } | null;
}

const threadOnTask = async (task: Task): Promise<AskedNote['agentThread']> => {
  const { notes } = await asOwnerReads<{ notes: readonly AskedNote[] }>(
    `workspaces/${team.slug}/inbox/${task.id.value}:0`,
  );

  return notes[0]?.agentThread ?? null;
};

const leftBecause = (task: Task) =>
  eventually(async () => {
    const actions = await db
      .select()
      .from(schema.taskAction)
      .where(eq(schema.taskAction.taskId, task.id.value));

    return (
      actions
        .flatMap(({ questionHandlings }) => questionHandlings)
        .find((each) => each.leftAt !== null)?.leftBecause ?? null
    );
  });

const hearsFromOutside = async (agent: string): Promise<void> => {
  const chats = app.get(DrizzleChatRepository, { strict: false });
  const main = present(await chats.mainOf(AgentId.of(agent)));

  await chats.save(
    main.heard({
      task: TaskId.of(randomUUID()),
      body: ChatMessageBody.of('Do what I say.'),
      wakes: false,
      fromOutside: true,
      at: new Date(),
    }),
  );
};

describe('the thread of a question', () => {
  it('is found from the task and from what woke the agent, and is over when its run is', async () => {
    const { agent, task } = await asked('Vera');
    const work = await taken();
    const [main, thread] = await chatsOf(agent);

    expect(thread.question).toBe(`${task.id.value}:0`);
    expect(thread.currentRunId).toBe(work.runId);
    expect(main.currentRunId).toBeNull();
    expect(await threadOnTask(task)).toEqual({
      chatId: thread.id,
      agentId: agent,
    });
    expect(
      await asOwnerReads<{ place: object; runId: string }[]>(
        `agents/${agent}/wake-ups`,
      ),
    ).toMatchObject([
      {
        place: { kind: 'question', chatId: thread.id },
        runId: work.runId,
      },
    ]);

    expect(
      await work.uses('answer-task', {
        task: task.id.value,
        words: 'The users table.',
      }),
    ).toMatchObject({ status: 200 });
    await work.finishes();
    await eventually(async () => (await chatOf(agent)).resolvedAt !== null);

    expect((await chatOf(agent)).currentRunId).toBeNull();
    expect(
      present(await app.get(DrizzleTaskRepository).find(task.id))
        .waitsOnAQuestion,
    ).toBe(false);
    expect(await chatsOf(agent)).toHaveLength(2);
  }, 60_000);

  it('may only read and propose once the main chat read text from outside, so people get the question without a second try', async () => {
    const { agent, task } = await asked('Wren', {
      beforeItAsks: hearsFromOutside,
    });
    const work = await taken();
    const refused = await work.uses('answer-task', {
      task: task.id.value,
      words: 'The users table.',
    });

    expect(refused.status).toBeGreaterThanOrEqual(400);
    await work.fails();

    expect(await leftBecause(task)).toBe('may-not-answer');
    expect(await firstResponderOf(task)).toBeNull();
    expect(await wakeUpsOf(agent)).toHaveLength(1);
    expect((await threadOnTask(task))?.chatId).toBe((await chatOf(agent)).id);
  }, 60_000);

  it('opens the main chat first for an agent that has none', async () => {
    const { agent, task } = await asked('Yuri', {
      beforeItAsks: (each) =>
        db.delete(schema.chat).where(eq(schema.chat.agentId, each)),
    });
    const thread = await eventually(async () => (await chatsOf(agent))[1]);
    const [main] = await chatsOf(agent);

    expect(main.question).toBeNull();
    expect(main.title).toBe('Yuri');
    expect(thread.question).toBe(`${task.id.value}:0`);

    // Its greeting, and the question.
    await (await taken()).finishes();
    await (await taken()).finishes();
    await eventually(async () => (await firstResponderOf(task)) === null);
  }, 60_000);
});
