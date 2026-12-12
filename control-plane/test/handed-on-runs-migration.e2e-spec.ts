import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import type { INestApplication } from '@nestjs/common';
import type { DrizzleDatabase } from '@platform/persistence/drizzle/drizzle.client';
import { DRIZZLE } from '@platform/persistence/drizzle/drizzle.constants';
import { DrizzleTaskRepository } from '@work/infrastructure/persistence/drizzle/repositories/task.repository';
import { inArray, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { openApp } from './support/app';
import * as schema from './support/schema';
import { insertStations } from './support/stations';
import { type CreatedTeam, createTeam } from './support/team';

const MIGRATION = readFileSync(
  join(
    __dirname,
    '..',
    'drizzle',
    '20261212032311_r11_handed_on_runs_succeed.sql',
  ),
  'utf8',
);

const HOUR_MS = 60 * 60 * 1000;

let app: INestApplication;
let db: DrizzleDatabase;
let team: CreatedTeam;

beforeAll(async () => {
  app = await openApp();
  db = app.get<DrizzleDatabase>(DRIZZLE);
  team = await createTeam(
    db,
    app.get(DrizzleTaskRepository),
    `handed-on-${randomUUID().slice(0, 8)}`,
  );
});

afterAll(async () => {
  await app.close();
});

const stationAt = async (key: string, position: number): Promise<string> => {
  const id = randomUUID();

  await insertStations(db, {
    id,
    workspaceId: team.workspaceId.value,
    lineId: team.line.id.value,
    key,
    name: key,
    position,
    kind: 'work',
  });
  return id;
};

const ranAt = async (
  stationId: string,
  resolution: 'moved-on' | 'accepted',
): Promise<void> => {
  const beganAt = new Date(Date.now() - 30 * HOUR_MS);
  const endedAt = new Date(beganAt.getTime() + 10 * 60 * 1000);

  await db.insert(schema.runFact).values({
    runId: `run_${randomUUID()}`,
    workspaceId: team.workspaceId.value,
    teamId: team.teamId.value,
    lineId: team.line.id.value,
    stationId,
    taskId: `task_${randomUUID()}`,
    harness: 'claude-code',
    model: 'claude-sonnet-4-5',
    effort: 'medium',
    repositories: ['acme/api'],
    skills: [],
    fingerprint: 'a'.repeat(64),
    agentFingerprint: 'a'.repeat(64),
    startedAt: beganAt,
    endedAt,
    beganAt,
    queuedMs: 0,
    runningMs: 10 * 60 * 1000,
    endedAs: 'completed',
    ending: 'completed',
    resolution,
    ran: true,
    ranAConfig: false,
    runNumber: 1,
    asked: false,
    usageRecorded: true,
    dismissals: [],
    memories: {
      briefed: [],
      cut: [],
      read: [],
      recalled: [],
      delivered: [],
      cutThenRead: [],
      used: false,
    },
  });
};

const measured = (measure: string, uncompared: string | null) => ({
  measure,
  before: null,
  after: null,
  difference: null,
  verdict: null,
  uncompared,
  currency: 'USD',
  runsBefore: 30,
  runsAfter: 10,
  likeWithLike: true,
});

const closedAt = async (stationId: string): Promise<string> => {
  const id = randomUUID();

  await db.insert(schema.configChangeOutcome).values({
    id,
    workspaceId: team.workspaceId.value,
    teamId: team.teamId.value,
    lineId: team.line.id.value,
    stationId,
    fingerprintBefore: 'a'.repeat(64),
    fingerprintAfter: 'b'.repeat(64),
    firstRunId: randomUUID(),
    tookEffectAt: new Date(Date.now() - 20 * HOUR_MS),
    pending: false,
    collected: 10,
    closedAt: new Date(Date.now() - 10 * HOUR_MS),
    closedAs: 'closed',
    measures: [
      measured('follow-ups-per-run', null),
      measured('sent-back-or-held-rate', null),
      measured('cost-per-accepted-run', 'no-accepted-run'),
    ],
  });
  return id;
};

describe('moving stored change outcomes to runs that handed their work on (R11-P3-24)', () => {
  it('measures again an outcome at a station whose runs hand on, and renames the cost measure of the rest', async () => {
    const handsOn = await stationAt('implement', 1);
    const endOfLine = await stationAt('release', 2);
    await ranAt(handsOn, 'moved-on');
    await ranAt(endOfLine, 'accepted');
    const reopened = await closedAt(handsOn);
    const kept = await closedAt(endOfLine);

    await db.execute(sql.raw(MIGRATION));

    const rows = await db
      .select()
      .from(schema.configChangeOutcome)
      .where(inArray(schema.configChangeOutcome.id, [reopened, kept]));
    const byId = new Map(rows.map((each) => [each.id, each]));

    expect(byId.get(reopened)).toMatchObject({
      closedAt: null,
      closedAs: null,
      measures: null,
      baseline: null,
    });
    expect(byId.get(reopened)?.remeasureAt).toBeInstanceOf(Date);
    expect(byId.get(kept)).toMatchObject({
      closedAs: 'closed',
      remeasureAt: null,
    });
    expect(
      byId.get(kept)?.measures?.map((each) => [each.measure, each.uncompared]),
    ).toEqual([
      ['follow-ups-per-run', null],
      ['sent-back-or-held-rate', null],
      ['cost-per-successful-run', 'no-successful-run'],
    ]);
  }, 60_000);
});
