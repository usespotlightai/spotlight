import { randomUUID } from 'node:crypto';

import type { LeftOutCause } from '@insights/domain/value-objects/left-out-cause';
import { DrizzleStationConfigRuns } from '@insights/infrastructure/persistence/drizzle/readers/station-config-runs.reader';
import { DrizzleContext } from '@platform/persistence/drizzle/drizzle.context';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { openDatabase, type TestDatabase } from './support/database';
import * as schema from './support/schema';

const HOUR = 60 * 60 * 1000;
const NOW = new Date('2026-12-04T14:00:00.000Z').getTime();
const ago = (hours: number) => new Date(NOW - hours * HOUR);

const OLD = 'a'.repeat(64);
const LIVE = 'b'.repeat(64);
const PLACE = {
  workspaceId: 'workspace_1',
  teamId: 'team_1',
  stationId: 'station_impl',
};

const USD_20 = { currency: 'USD', latest: 20 };

let database: TestDatabase;

const ranAt = async (
  endedAt: Date,
  fingerprint: string | null,
  {
    cost = null,
    currency = 'USD',
    leftOut = null,
    stationId = PLACE.stationId,
  }: {
    readonly cost?: number | null;
    readonly currency?: string;
    readonly leftOut?: LeftOutCause | null;
    readonly stationId?: string;
  } = {},
): Promise<void> => {
  await database.db.insert(schema.runFact).values({
    runId: `run_${randomUUID()}`,
    workspaceId: PLACE.workspaceId,
    teamId: PLACE.teamId,
    lineId: 'line_1',
    stationId,
    taskId: `task_${randomUUID()}`,
    fingerprint,
    harness: 'claude-code',
    repositories: [],
    skills: [],
    endedAt,
    beganAt: new Date(endedAt.getTime() - HOUR / 2),
    endedAs: leftOut === 'cancelled' ? 'cancelled' : 'completed',
    ending: leftOut === 'cancelled' ? 'cancelled' : 'completed',
    resolution: 'other',
    ran: leftOut !== 'cancelled',
    leftOut,
    ranAConfig: false,
    runNumber: 1,
    asked: false,
    usageRecorded: cost !== null,
    harnessCost: cost,
    harnessCurrency: cost === null ? null : currency,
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

beforeAll(async () => {
  database = await openDatabase('station_config_runs');
}, 60_000);

afterAll(async () => {
  await database.close();
});

describe('the live runs of a station config (DOP-43, e2e)', () => {
  it('counts the runs on the config apart from those on others, and reads the costs of its latest ones priced in the currency', async () => {
    await ranAt(ago(30), OLD, { cost: 0.14 });
    await ranAt(ago(29), OLD, { cost: 0.13 });
    await ranAt(ago(28), null);
    await ranAt(ago(5), LIVE, { cost: 2.1 });
    await ranAt(ago(4), LIVE);
    await ranAt(ago(3.5), LIVE, { cost: 1.8, currency: 'EUR' });
    await ranAt(ago(3), LIVE, { cost: 1.9 });
    await ranAt(ago(2), LIVE, { cost: 9, leftOut: 'setup' });
    await ranAt(ago(1), LIVE, { leftOut: 'cancelled' });
    await ranAt(ago(1), LIVE, { cost: 5, stationId: 'station_review' });

    const runs = new DrizzleStationConfigRuns(new DrizzleContext(database.db));

    expect(await runs.of(PLACE, LIVE, USD_20)).toEqual({
      onConfig: 4,
      onOtherConfigs: 2,
      latestCosts: [
        { amount: 1.9, currency: 'USD' },
        { amount: 2.1, currency: 'USD' },
      ],
    });
    expect(
      (await runs.of(PLACE, LIVE, { currency: 'USD', latest: 1 })).latestCosts,
    ).toEqual([{ amount: 1.9, currency: 'USD' }]);
    expect(
      await runs.of({ ...PLACE, stationId: 'station_none' }, LIVE, USD_20),
    ).toEqual({ onConfig: 0, onOtherConfigs: 0, latestCosts: [] });
  }, 60_000);
});
