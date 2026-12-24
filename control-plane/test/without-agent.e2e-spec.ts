import { randomUUID } from 'node:crypto';

import type { INestApplication } from '@nestjs/common';
import type { DrizzleDatabase } from '@platform/persistence/drizzle/drizzle.client';
import { DRIZZLE } from '@platform/persistence/drizzle/drizzle.constants';
import { DrizzleTaskRepository } from '@work/infrastructure/persistence/drizzle/repositories/task.repository';
import type { TaskResponseDto } from '@work/presentation/http/dto/task.response.dto';
import { afterAll, beforeAll, beforeEach, describe, it } from 'vitest';

import { agentStationOn } from './support/agent-station';
import { openApp, served, TEST_USER_HEADER } from './support/app';
import { bodyOf } from './support/body';
import { createTeam } from './support/team';

let app: INestApplication;
let db: DrizzleDatabase;
let team: Awaited<ReturnType<typeof createTeam>>;
let build: string;

const teamPath = () => `/api/teams/${team.teamId.value}`;
const linePath = () => `${teamPath()}/lines/${team.line.id.value}`;

const adding = (stationId: string, onlyWithoutAgent: boolean) =>
  served(app)
    .post(`${linePath()}/stations/${stationId}/tasks`)
    .set(TEST_USER_HEADER, team.owner.value)
    .send({ title: 'Drain the queue', onlyWithoutAgent });

const added = async (): Promise<TaskResponseDto> =>
  bodyOf<TaskResponseDto>(await adding(team.stationId.value, true).expect(201));

const moving = (
  task: TaskResponseDto,
  stationId: string,
  onlyWithoutAgent: boolean,
) =>
  served(app)
    .post(`${linePath()}/tasks/${task.id}/move`)
    .set(TEST_USER_HEADER, team.owner.value)
    .send({
      stationId,
      afterTaskId: null,
      revision: task.revision,
      onlyWithoutAgent,
    });

const deleting = (task: TaskResponseDto, onlyWithoutAgent: boolean) =>
  served(app)
    .delete(`${teamPath()}/tasks/${task.id}`)
    .query({ onlyWithoutAgent })
    .set(TEST_USER_HEADER, team.owner.value);

const blocked = (task: TaskResponseDto, by: TaskResponseDto) =>
  served(app)
    .put(`${teamPath()}/tasks/${task.id}/blocked-by`)
    .set(TEST_USER_HEADER, team.owner.value)
    .send({ blockedBy: [by.id] })
    .expect(200);

beforeAll(async () => {
  app = await openApp();
  db = app.get(DRIZZLE);
}, 60_000);

beforeEach(async () => {
  team = await createTeam(
    db,
    app.get(DrizzleTaskRepository),
    `no-agent-${randomUUID().slice(0, 8)}`,
  );
  build = await agentStationOn(db, team);
});

afterAll(async () => {
  await app.close();
});

describe('a change that waited for a connection', () => {
  it('adds no task at a station with an agent', async () => {
    await adding(build, true).expect(422);
    await adding(build, false).expect(201);
  });

  it('moves a task between stations with no agent, and to no other', async () => {
    const task = await added();

    await moving(task, build, true).expect(422);
    await moving(task, team.line.completed.id.value, true).expect(200);
  });

  it('completes and deletes no task that another one waits for', async () => {
    const [blocker, waiting] = [await added(), await added()];
    await blocked(waiting, blocker);

    await moving(blocker, team.line.completed.id.value, true).expect(422);
    await deleting(blocker, true).expect(422);
    await deleting(blocker, false).expect(204);
  });

  it('assigns and blocks a task only when nobody changed it meanwhile', async () => {
    const [task, blocker] = [await added(), await added()];
    const put = (what: string, body: object) =>
      served(app)
        .put(`${teamPath()}/tasks/${task.id}/${what}`)
        .set(TEST_USER_HEADER, team.owner.value)
        .send(body);
    const [none, ada] = [null, team.owner.value];

    await put('assignee', {
      assigneeId: ada,
      expectedAssigneeId: randomUUID(),
    }).expect(409);
    await put('assignee', { assigneeId: none, expectedAssigneeId: ada }).expect(
      200,
    );
    await put('assignee', { assigneeId: ada, expectedAssigneeId: ada }).expect(
      409,
    );
    await put('blocked-by', {
      blockedBy: [],
      expectedBlockedBy: [blocker.id],
    }).expect(409);
    await put('blocked-by', {
      blockedBy: [blocker.id],
      expectedBlockedBy: [],
    }).expect(200);
  });

  it('is refused when another person is signed in by then', async () => {
    const meantFor = (userId: string) =>
      served(app)
        .get(`${teamPath()}/tasks`)
        .set(TEST_USER_HEADER, team.owner.value)
        .set('Spotlight-User', userId);

    await meantFor(randomUUID()).expect(401);
    await meantFor(team.owner.value).expect(200);
  });
});
