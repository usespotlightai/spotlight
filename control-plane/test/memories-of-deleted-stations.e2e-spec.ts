import { randomUUID } from 'node:crypto';

import type { INestApplication } from '@nestjs/common';
import type { DrizzleDatabase } from '@platform/persistence/drizzle/drizzle.client';
import { DRIZZLE } from '@platform/persistence/drizzle/drizzle.constants';
import { DrizzleTaskRepository } from '@work/infrastructure/persistence/drizzle/repositories/task.repository';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { openApp, served, TEST_USER_HEADER } from './support/app';
import { bodyOf } from './support/body';
import { seedMemory } from './support/memories';
import { aDispatch, outcomeOf, RAN_IN, requestedByTask } from './support/runs';
import * as schema from './support/schema';
import { insertStations } from './support/stations';
import { createTeam } from './support/team';

const MINUTE = 60_000;
const NOW = Date.now();

const ago = (minutes: number) => new Date(NOW - minutes * MINUTE);

describe('the memories of a run whose station is deleted (e2e)', () => {
  let app: INestApplication;
  let db: DrizzleDatabase;

  beforeAll(async () => {
    app = await openApp();
    db = app.get(DRIZZLE);
  }, 60_000);

  afterAll(async () => {
    await app.close();
  });

  it('are still shown to a person of its team', async () => {
    const team = await createTeam(
      db,
      app.get(DrizzleTaskRepository),
      `memories-${randomUUID().slice(0, 8)}`,
    );
    const stationId = randomUUID();
    const runId = randomUUID();

    await db
      .update(schema.station)
      .set({ position: 2 })
      .where(eq(schema.station.key, 'completed'));
    await insertStations(db, {
      id: stationId,
      workspaceId: team.workspaceId.value,
      lineId: team.line.id.value,
      key: 'build',
      name: 'Build',
      position: 1,
    });
    await db.insert(schema.run).values({
      id: runId,
      workspaceId: team.workspaceId.value,
      harness: 'dev',
      lineId: team.line.id.value,
      ...requestedByTask(team.list.id.value, { teamId: team.teamId.value }),
      state: 'completed',
      ...outcomeOf('completed'),
      spec: {
        command: { executable: 'sh', args: [] },
        briefing: 'do the thing',
        handover: { options: [], noteLimit: 0 },
        resume: {},
      },
      createdAt: ago(15),
      ranIn: RAN_IN,
      startedAt: ago(14),
      firstStartedAt: ago(14),
      queuedMs: MINUTE,
      runningMs: 4 * MINUTE,
      endedAt: ago(10),
    });
    await db.insert(schema.dispatch).values(
      aDispatch({
        runId,
        workspaceId: team.workspaceId.value,
        teamId: team.teamId.value,
        taskId: team.list.id.value,
        stationId,
        orderedAt: ago(15),
        endedAt: ago(10),
      }),
    );
    const memory = await seedMemory(db, {
      workspaceId: team.workspaceId.value,
      teamId: team.teamId.value,
      name: 'upload-retries',
      body: 'Uploads retry in the request, never from a queue.',
    });
    await db.insert(schema.memoryUse).values({
      revisionId: memory.revisionId,
      runId,
      via: 'recalled',
      at: ago(12),
    });

    const shown = async () => {
      const answer = await served(app)
        .get(`/api/teams/${team.teamId.value}/runs/${runId}/memories`)
        .set(TEST_USER_HEADER, team.owner.value);

      return {
        status: answer.status,
        recalled: bodyOf<{ recalled?: { key: string }[] }>(
          answer,
        ).recalled?.map((each) => each.key),
      };
    };
    const asBefore = { status: 200, recalled: [memory.key] };

    expect(await shown()).toEqual(asBefore);

    await db
      .delete(schema.workStation)
      .where(eq(schema.workStation.stationId, stationId));
    await db.delete(schema.station).where(eq(schema.station.id, stationId));
    await db
      .update(schema.station)
      .set({ position: 1 })
      .where(eq(schema.station.key, 'completed'));

    expect(await shown()).toEqual(asBefore);
  }, 60_000);
});
