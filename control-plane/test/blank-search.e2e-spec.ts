import { randomUUID } from 'node:crypto';

import type { INestApplication } from '@nestjs/common';
import { DRIZZLE } from '@platform/persistence/drizzle/drizzle.constants';
import { DrizzleTaskRepository } from '@work/infrastructure/persistence/drizzle/repositories/task.repository';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { openApp, served, TEST_USER_HEADER } from './support/app';
import { createTeam } from './support/team';

let app: INestApplication;
let team: Awaited<ReturnType<typeof createTeam>>;

beforeAll(async () => {
  app = await openApp();
  team = await createTeam(
    app.get(DRIZZLE),
    app.get(DrizzleTaskRepository),
    `search-${randomUUID().slice(0, 8)}`,
  );
}, 60_000);

afterAll(async () => {
  await app.close();
});

const asked = (path: string) =>
  served(app)
    .get(`/api/teams/${team.teamId.value}/${path}`)
    .set(TEST_USER_HEADER, team.owner.value);

describe('a blank search (e2e)', () => {
  it.each([
    'maintenance/patterns',
    'maintenance/patterns?search=',
    'maintenance/patterns?search=%20%20',
    'chats?search=',
    'chats?search=%20',
    'runs?search=',
    'runs?search=%20',
  ])('is refused as invalid on %s', async (path) => {
    const response = await asked(path).expect(422);

    expect(JSON.stringify(response.body)).toContain('Search must not be empty');
  });

  it('lists every memory, as no search does', async () => {
    const all = await asked('memories').expect(200);
    const blank = await asked('memories?search=%20').expect(200);

    expect(blank.body).toEqual(all.body);
  });
});
