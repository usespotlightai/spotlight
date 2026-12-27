import { randomUUID } from 'node:crypto';

import type { INestApplication } from '@nestjs/common';
import type { DrizzleDatabase } from '@platform/persistence/drizzle/drizzle.client';
import { DRIZZLE } from '@platform/persistence/drizzle/drizzle.constants';
import { firstOf } from '@shared-kernel/domain/item-at';
import { DrizzleTaskRepository } from '@work/infrastructure/persistence/drizzle/repositories/task.repository';
import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import {
  openApp,
  served,
  TEST_USER_HEADER,
  usageDetectionLooked,
} from './support/app';
import { bodyOf } from './support/body';
import { insertReader } from './support/reader';
import * as schema from './support/schema';
import { insertStations } from './support/stations';
import { type CreatedTeam, createTeam } from './support/team';

interface LineBody {
  readonly maxOpen: number;
  readonly searchMaxOpen: number;
  readonly enabled: boolean;
  readonly station: string | null;
  readonly needsStation: boolean;
  readonly stationWarning: string | null;
  readonly stationDelivers: string | null;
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

const ADMIN_TOKEN = `admin.${randomUUID()}`;

beforeAll(async () => {
  app = await openApp(undefined, {
    env: { SPOTLIGHT_ADMIN_TOKEN: ADMIN_TOKEN },
  });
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
  it('turns maintenance on at the one work station, and keeps it on once a second work station comes, asking for a station only for code fixes (R11 F13)', async () => {
    await workStation('build', 'Build', 1);

    expect(await linePatterns()).toMatchObject({
      enabled: true,
      station: 'Build',
      needsStation: false,
      stationWarning:
        "Build can't open pull requests, nor can any station it hands to.",
      stationDelivers: 'never',
    });

    await workStation('plan', 'Plan', 2);

    expect(await linePatterns()).toMatchObject({
      enabled: true,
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

describe('the slots of a line', () => {
  it('keeps 1 station search open apart from its maintenance tasks on a line stored before the setting, and the number the line sets (DOP-7)', async () => {
    expect(await linePatterns()).toMatchObject({
      maxOpen: 2,
      searchMaxOpen: 1,
    });

    await db
      .update(schema.line)
      .set({
        maintenance: {
          enabled: true,
          station: 'plan',
          maxOpen: 2,
          searchMaxOpen: 3,
          file: 'ask',
        },
      })
      .where(eq(schema.line.id, team.line.id.value));

    expect(await linePatterns()).toMatchObject({
      maxOpen: 2,
      searchMaxOpen: 3,
    });
  });
});

describe('sweeping a line for usage patterns now (DOP-6)', () => {
  const scheduleOf = async () =>
    firstOf(
      await db
        .select()
        .from(schema.usageDetectionSchedule)
        .where(eq(schema.usageDetectionSchedule.lineId, team.line.id.value)),
    );

  it('sweeps the line on the next tick when a team member asks, and schedules the next sweep 6 hours on', async () => {
    const asked = new Date();
    const answer = bodyOf<{ lineId: string; sweepDueAt: string }>(
      await served(app)
        .post(
          `/api/teams/${team.teamId.value}/lines/${team.line.id.value}/maintenance/usage-sweep`,
        )
        .set(TEST_USER_HEADER, team.owner.value)
        .expect(202),
    );

    expect(answer.lineId).toBe(team.line.id.value);
    expect(new Date(answer.sweepDueAt).getTime()).toBeLessThanOrEqual(
      Date.now(),
    );

    await usageDetectionLooked(app);

    expect((await scheduleOf())?.sweepDueAt.getTime()).toBeGreaterThan(
      asked.getTime() + 5 * 60 * 60 * 1000,
    );
  });

  it('answers 403 to a person who only reads the workspace, and sweeps nothing', async () => {
    const before = await scheduleOf();
    const refused = await served(app)
      .post(
        `/api/teams/${team.teamId.value}/lines/${team.line.id.value}/maintenance/usage-sweep`,
      )
      .set(TEST_USER_HEADER, await insertReader(db, team.workspaceId))
      .expect(403);

    expect(JSON.stringify(refused.body)).toContain(
      'Only members of the team and workspace admins can sweep its lines for patterns.',
    );
    expect((await scheduleOf())?.sweepDueAt).toEqual(before?.sweepDueAt);
  });

  it('sweeps a line from the admin API, and answers 404 for a line that does not exist or a team the caller is not on', async () => {
    await served(app)
      .post(`/api/admin/lines/${team.line.id.value}/usage-sweep`)
      .set('Authorization', `Bearer ${ADMIN_TOKEN}`)
      .expect(202);
    await served(app)
      .post(`/api/admin/lines/${randomUUID()}/usage-sweep`)
      .set('Authorization', `Bearer ${ADMIN_TOKEN}`)
      .expect(404);
    await served(app)
      .post(
        `/api/teams/${randomUUID()}/lines/${team.line.id.value}/maintenance/usage-sweep`,
      )
      .set(TEST_USER_HEADER, team.owner.value)
      .expect(404);
  });
});
