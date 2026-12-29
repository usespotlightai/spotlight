import { randomUUID } from 'node:crypto';

import type { INestApplication } from '@nestjs/common';
import type { DrizzleDatabase } from '@platform/persistence/drizzle/drizzle.client';
import { DRIZZLE } from '@platform/persistence/drizzle/drizzle.constants';
import { DrizzleTaskRepository } from '@work/infrastructure/persistence/drizzle/repositories/task.repository';
import type { TaskResponseDto } from '@work/presentation/http/dto/task.response.dto';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { openApp, served, TEST_USER_HEADER } from './support/app';
import { bodyOf } from './support/body';
import * as schema from './support/schema';
import { createTeam } from './support/team';

let app: INestApplication;
let db: DrizzleDatabase;
let team: Awaited<ReturnType<typeof createTeam>>;

beforeAll(async () => {
  app = await openApp();
  db = app.get(DRIZZLE);
}, 60_000);

beforeEach(async () => {
  team = await createTeam(
    db,
    app.get(DrizzleTaskRepository),
    `once-${randomUUID().slice(0, 8)}`,
  );
});

afterAll(async () => {
  await app.close();
});

const sent = (id: string, title = 'Drain the queue') =>
  served(app)
    .post(
      `/api/teams/${team.teamId.value}/lines/${team.line.id.value}/stations/${team.stationId.value}/tasks`,
    )
    .set(TEST_USER_HEADER, team.owner.value)
    .send({ id, title });

const titlesOf = async (id: string) =>
  (await db.select().from(schema.task).where(eq(schema.task.id, id))).map(
    (each) => each.title,
  );

describe('a task added with an id of its own', () => {
  it('keeps that id, and is not added again when the request is repeated', async () => {
    const id = randomUUID();

    expect(bodyOf<TaskResponseDto>(await sent(id).expect(201)).id).toBe(id);
    await sent(id, 'Another title').expect(409);

    expect(await titlesOf(id)).toEqual(['Drain the queue']);
  });

  it('is added once when the same request arrives twice at the same time', async () => {
    const id = randomUUID();
    const answers = await Promise.all([sent(id), sent(id), sent(id)]);

    expect(answers.map((each) => each.status).sort((a, b) => a - b)).toEqual([
      201, 409, 409,
    ]);
    expect(await titlesOf(id)).toHaveLength(1);
  });

  it('refuses an id that is not a UUID', async () => {
    await sent('../secret').expect(400);
  });
});
