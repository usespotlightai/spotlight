import { randomUUID } from 'node:crypto';

import type { INestApplication } from '@nestjs/common';
import type { DrizzleDatabase } from '@platform/persistence/drizzle/drizzle.client';
import { DRIZZLE } from '@platform/persistence/drizzle/drizzle.constants';
import { DrizzleTaskRepository } from '@work/infrastructure/persistence/drizzle/repositories/task.repository';
import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { openApp, served, TEST_USER_HEADER } from './support/app';
import { bodyOf } from './support/body';
import * as schema from './support/schema';
import { insertStations } from './support/stations';
import { type CreatedTeam, createTeam } from './support/team';

interface LineBody {
  readonly enabled: boolean;
  readonly station: string | null;
  readonly needsStation: boolean;
}

let app: INestApplication;
let db: DrizzleDatabase;
let team: CreatedTeam;

const linePatterns = async (): Promise<LineBody> =>
  bodyOf<LineBody>(
    await served(app)
      .get(
        `/api/teams/${team.teamId.value}/lines/${team.line.id.value}/maintenance/patterns`,
      )
      .set(TEST_USER_HEADER, team.owner.value)
      .expect(200),
  );

const workStation = async (key: string, name: string, position: number) => {
  await db
    .update(schema.station)
    .set({ position: position + 1 })
    .where(
      and(
        eq(schema.station.lineId, team.line.id.value),
        eq(schema.station.kind, 'completed'),
      ),
    );
  await insertStations(db, {
    id: randomUUID(),
    workspaceId: team.workspaceId.value,
    lineId: team.line.id.value,
    key,
    name,
    position,
    kind: 'work',
  });
};

beforeAll(async () => {
  app = await openApp();
  db = app.get(DRIZZLE);
  team = await createTeam(
    db,
    app.get(DrizzleTaskRepository),
    `maintenance-station-${randomUUID().slice(0, 8)}`,
  );
});

afterAll(async () => {
  await app.close();
});

describe('the maintenance station of a line with no maintenance block', () => {
  it('turns maintenance on at the one work station, and off once a second work station names none', async () => {
    await workStation('build', 'Build', 1);

    expect(await linePatterns()).toMatchObject({
      enabled: true,
      station: 'Build',
      needsStation: false,
    });

    await workStation('plan', 'Plan', 2);

    expect(await linePatterns()).toMatchObject({
      enabled: false,
      station: null,
      needsStation: true,
    });
  });

  it('follows the station a maintenance block names on a line with several work stations', async () => {
    await db
      .update(schema.line)
      .set({
        maintenance: {
          enabled: true,
          station: 'plan',
          maxOpen: 2,
          file: 'ask',
        },
      })
      .where(eq(schema.line.id, team.line.id.value));

    expect(await linePatterns()).toMatchObject({
      enabled: true,
      station: 'Plan',
      needsStation: false,
    });
  });
});
