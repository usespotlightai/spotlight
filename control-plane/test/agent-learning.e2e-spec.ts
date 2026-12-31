import { randomUUID } from 'node:crypto';

import type { INestApplication } from '@nestjs/common';
import type { DrizzleDatabase } from '@platform/persistence/drizzle/drizzle.client';
import { DRIZZLE } from '@platform/persistence/drizzle/drizzle.constants';
import {
  TRANSACTION,
  type TransactionPort,
} from '@shared-kernel/application/ports/transaction.port';
import { present } from '@shared-kernel/domain/present.fake-spec';
import { AgentId } from '@shared-kernel/domain/value-objects/agent-id.vo';
import { HarnessId } from '@shared-kernel/domain/value-objects/harness-id.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { StationKey } from '@shared-kernel/domain/value-objects/station-key.vo';
import type { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { Chat } from '@work/domain/aggregates/chat.aggregate';
import { Task } from '@work/domain/aggregates/task.aggregate';
import { AgentStart } from '@work/domain/value-objects/agent-start.vo';
import { ChatMessageBody } from '@work/domain/value-objects/chat-message-body.vo';
import { ChatSetup } from '@work/domain/value-objects/chat-setup.vo';
import { ChatTitle } from '@work/domain/value-objects/chat-title.vo';
import { deliveryLineOf } from '@work/domain/value-objects/line-map.fake-spec';
import type { LineMap } from '@work/domain/value-objects/line-map.vo';
import { SpeakingAgent } from '@work/domain/value-objects/speaking-agent.vo';
import { TaskNoteBody } from '@work/domain/value-objects/task-note-body.vo';
import { TaskRank } from '@work/domain/value-objects/task-rank.vo';
import { TaskTitle } from '@work/domain/value-objects/task-title.vo';
import { everybodyActs } from '@work/domain/value-objects/team-actors.fake-spec';
import { TeamStanding } from '@work/domain/value-objects/team-standing.vo';
import { Voice } from '@work/domain/value-objects/voice.vo';
import { DrizzleChatRepository } from '@work/infrastructure/persistence/drizzle/repositories/chat.repository';
import { DrizzleTaskRepository } from '@work/infrastructure/persistence/drizzle/repositories/task.repository';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { openApp, served, TEST_USER_HEADER } from './support/app';
import { bodyOf } from './support/body';
import { eventually } from './support/eventually';
import { seedMemory } from './support/memories';
import { deleteRunnersOf } from './support/runners';
import { aDispatch, requestedByChat } from './support/runs';
import * as schema from './support/schema';
import { insertStations } from './support/stations';
import { createTeam } from './support/team';

interface Review {
  readonly memories: readonly {
    readonly id: string;
    readonly body: string;
    readonly state: string;
    readonly scope: string;
    readonly restsOn: string;
    readonly forgets: { readonly key: string; readonly reason: string } | null;
    readonly notes: readonly { readonly text: string }[];
    readonly steps: readonly unknown[];
    readonly alike: readonly { readonly key: string; readonly body: string }[];
  }[];
}

interface Problem {
  readonly message: string;
}

const NOW = new Date();
const JUNO = SpeakingAgent.of({ id: randomUUID(), name: 'Juno' });
const HOST = `host-learning-${randomUUID().slice(0, 8)}`;
const IMAGE = 'ghcr.io/acme/runner:main';
const POOL_TOKEN = `${'l'.repeat(8)}${randomUUID().replaceAll('-', '')}`;

let app: INestApplication;
let db: DrizzleDatabase;
let team: Awaited<ReturnType<typeof createTeam>>;
let tasks: DrizzleTaskRepository;
let line: LineMap;
let runId: string;
let token: string;

const http = () => served(app);

const said = (words: string, voice: Voice) => ({
  line,
  body: TaskNoteBody.of(words),
  at: NOW,
  voice,
});

// A task of Juno, whose question a person answers with these words.
const answeredWith = async (words: string): Promise<TaskId> => {
  const asked = Task.add({
    line,
    at: present(line.stationKeyed(StationKey.of('implementation'))).id,
    title: TaskTitle.of('Fix the deploy'),
    rank: TaskRank.of('i'),
    startedByAgent: AgentStart.onItsOwn(JUNO),
    now: NOW,
    newId: () => randomUUID(),
  })
    .askedAbout(said('When does staging deploy?', Voice.station()), null)
    .passedToPeople(said('I do not know.', Voice.agent(JUNO)));

  await tasks.add(asked);

  const task = present(await tasks.find(asked.id));

  await tasks.save(
    task.answerAs(
      {
        person: team.owner,
        team: TeamStanding.of({
          seesTeam: true,
          actsOnTeam: true,
          memberOfTeam: true,
        }),
        actors: everybodyActs,
      },
      present(task.openConversation).from,
      said(words, Voice.person(team.owner)),
    ),
  );

  return asked.id;
};

const remember = (answer: string | null, body: Record<string, unknown>) =>
  http()
    .post(`/api/runs/${runId}/memories`)
    .set('Authorization', `Bearer ${token}`)
    .send({ ...body, answer });

const askForReview = (task: TaskId) =>
  http()
    .get(
      `/api/teams/${team.teamId.value}/tasks/${task.value}/runs/${runId}/memories`,
    )
    .set(TEST_USER_HEADER, team.owner.value);

const reviewOf = async (task: TaskId): Promise<Review['memories']> =>
  bodyOf<Review>(await askForReview(task).expect(200)).memories;

const reasonIn = (answered: Parameters<typeof bodyOf>[0]): string =>
  bodyOf<Problem>(answered).message;

beforeAll(async () => {
  app = await openApp();
  db = app.get(DRIZZLE);
  tasks = app.get(DrizzleTaskRepository);
  team = await createTeam(db, tasks, `learning-${randomUUID().slice(0, 8)}`);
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
  await http()
    .post(`/api/v1/resources/workspaces/${team.workspaceId.value}/runner-pools`)
    .set(TEST_USER_HEADER, team.owner.value)
    .set('Idempotency-Key', randomUUID())
    .send({ key: 'hosts', labels: ['linux'], token: POOL_TOKEN })
    .expect(201);

  runId = randomUUID();
  const chats = app.get(DrizzleChatRepository);
  const chat = Chat.openMain({
    workspaceId: line.workspaceId,
    teamId: line.teamId,
    agent: AgentId.of(JUNO.id.value),
    title: ChatTitle.of('Juno'),
    now: NOW,
    newId: () => randomUUID(),
  }).noted(ChatMessageBody.of('A person answered.'), NOW);

  await db.insert(schema.run).values({
    id: runId,
    workspaceId: team.workspaceId.value,
    ...requestedByChat(chat.id.value, { teamId: team.teamId.value }),
    harness: 'dev',
    state: 'queued',
    placement: [['linux']],
    spec: {
      checkouts: [],
      command: { executable: 'sh', args: [] },
      briefing: 'A person answered.',
      handover: { options: [], noteLimit: 0 },
      resume: {},
    },
  });
  await app.get<TransactionPort>(TRANSACTION).inTransaction(() =>
    chats.add(
      chat.assignRun(
        RunId.of(runId),
        NOW,
        ChatSetup.of({
          harness: HarnessId.of('dev'),
          model: null,
          effort: null,
          repositories: [],
        }),
      ),
    ),
  );
  await db.insert(schema.dispatch).values(
    aDispatch({
      runId,
      workspaceId: team.workspaceId.value,
      teamId: team.teamId.value,
      chatId: chat.id.value,
    }),
  );

  await http()
    .put(`/api/hosts/${HOST}`)
    .set('Authorization', `Bearer ${POOL_TOKEN}`)
    .send({
      bootId: 'boot_1',
      name: 'build-box',
      release: '0.1.0',
      containerRuntime: 'docker',
      capacity: 1,
      running: [],
      images: [
        {
          image: IMAGE,
          isDefault: true,
          harnesses: [{ id: 'dev', models: [] }],
        },
      ],
    })
    .expect(200);
  token = bodyOf<{ token: string }>(
    await http()
      .post('/api/hosts/claim')
      .set('Authorization', `Bearer ${POOL_TOKEN}`)
      .send({ host: HOST, image: IMAGE })
      .expect(200),
  ).token;

  await seedMemory(db, {
    workspaceId: team.workspaceId.value,
    teamId: team.teamId.value,
    name: 'staging-deploys',
    body: 'Staging deploys on Tuesdays.',
  });
}, 60_000);

afterAll(async () => {
  await deleteRunnersOf(db, team.workspaceId.value);
  await app.close();
});

describe('what an agent learns from the answer of a person', () => {
  it('is proposed on the task, rests on the answer and reaches the inbox', async () => {
    const task = await answeredWith('Invoices round down.');
    const lesson = { body: 'Invoices are rounded down.', scope: 'line' };

    const first = await remember(`${task.value}:2`, lesson).expect(201);
    const again = await remember(`${task.value}:2`, lesson).expect(201);

    expect(bodyOf<{ id: string }>(again).id).toBe(
      bodyOf<{ id: string }>(first).id,
    );
    expect(await reviewOf(task)).toEqual([
      expect.objectContaining({
        body: 'Invoices are rounded down.',
        state: 'proposed',
        scope: 'line',
        restsOn: 'answer',
        steps: [],
        notes: [expect.objectContaining({ text: 'Invoices round down.' })],
        alike: [],
      }),
    ]);
    await eventually(async () => {
      const { items } = bodyOf<{
        items: { taskId: string; parts?: { form: string | null }[] }[];
      }>(
        await http()
          .get(`/api/workspaces/${team.slug}/inbox?state=open`)
          .set(TEST_USER_HEADER, team.owner.value),
      );

      return items.some(
        (each) =>
          each.taskId === task.value &&
          each.parts?.some(({ form }) => form === 'memories'),
      );
    });
  });

  it('starts with the reference that the agent gets with the answer', async () => {
    const task = await answeredWith('The backup runs at night.');

    const told = await eventually(async () =>
      (
        await db
          .select({
            body: schema.chatMessage.body,
            notice: schema.chatMessage.notice,
          })
          .from(schema.chatMessage)
          .where(eq(schema.chatMessage.kind, 'noted'))
      ).find(({ body }) => body.includes('The backup runs at night.')),
    );

    expect(told.notice).toContain(`--answer ${task.value}:2`);
  });

  it('is proposed once for the team, in whatever form its words come', async () => {
    const one = await answeredWith('Partners raise limits by email.');
    const other = await answeredWith('Partners raise limits by email.');

    await remember(`${one.value}:2`, {
      body: 'Partners raise limits by email.',
    }).expect(201);
    const refused = await remember(`${other.value}:2`, {
      body: 'The partner raises a limit by emails.',
    }).expect(409);

    expect(reasonIn(refused)).toContain('already proposed to the team');
    expect(reasonIn(refused)).not.toContain('artner');
  });

  it('names what the team remembers on the subject, and replaces it', async () => {
    const task = await answeredWith('No, on Mondays.');
    const lesson = { body: 'Staging is deployed every Monday.' };

    const refused = await remember(`${task.value}:2`, lesson).expect(409);

    expect(reasonIn(refused)).toContain(
      '- staging-deploys: Staging deploys on Tuesdays.',
    );

    await remember(`${task.value}:2`, {
      ...lesson,
      replaces: 'staging-deploys',
    }).expect(201);

    expect(
      (await reviewOf(task)).map(({ scope, forgets, alike }) => ({
        scope,
        forgets: forgets?.key ?? null,
        alike,
      })),
    ).toEqual([
      { scope: 'team', forgets: null, alike: [] },
      { scope: 'team', forgets: 'staging-deploys', alike: [] },
    ]);
  });

  it('shows the people who decide what else the team remembers on it', async () => {
    const task = await answeredWith('Staging deploys take an hour.');

    await remember(`${task.value}:2`, {
      body: 'Staging deploys take an hour.',
      beside: ['staging-deploys'],
    }).expect(201);

    expect((await reviewOf(task)).map(({ alike }) => alike)).toEqual([
      [{ key: 'staging-deploys', body: 'Staging deploys on Tuesdays.' }],
    ]);
  });

  it('never comes from a quote, the agent itself or an unknown task', async () => {
    const quoted = await answeredWith('> Rotate keys monthly.');
    const lesson = { body: 'Keys rotate monthly.' };

    await remember(`${quoted.value}:2`, lesson).expect(422);
    await remember(`${quoted.value}:1`, lesson).expect(422);
    await remember(`${randomUUID()}:2`, lesson).expect(404);
    await remember(null, lesson).expect(422);
    await remember(null, { ...lesson, beside: ['staging-deploys'] }).expect(
      422,
    );

    await askForReview(quoted).expect(404);
  });
});
