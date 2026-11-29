import { randomUUID } from 'node:crypto';

import type { LeftOutCause } from '@insights/domain/value-objects/left-out-cause';
import { DrizzleStationRunCounts } from '@insights/infrastructure/persistence/drizzle/readers/station-run-counts.reader';
import { DrizzleContext } from '@platform/persistence/drizzle/drizzle.context';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { openDatabase, type TestDatabase } from './support/database';
import * as schema from './support/schema';

const HOUR = 60 * 60 * 1000;
const NOW = new Date('2026-11-20T12:00:00.000Z').getTime();
const ago = (hours: number) => new Date(NOW - hours * HOUR);

let database: TestDatabase;

const STATION = 'station_build';

const ranAt = async (
  endedAt: Date,
  {
    leftOut = null,
    stationId = STATION,
    supersededAt = null,
  }: {
    readonly leftOut?: LeftOutCause | null;
    readonly stationId?: string;
    readonly supersededAt?: Date | null;
  } = {},
): Promise<void> => {
  await database.db.insert(schema.runFact).values({
    runId: `run_${randomUUID()}`,
    workspaceId: 'workspace_1',
    teamId: 'team_1',
    lineId: 'line_1',
    stationId,
    taskId: `task_${randomUUID()}`,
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
    supersededAt,
    usageRecorded: false,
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
  database = await openDatabase('station_run_counts');
}, 60_000);

afterAll(async () => {
  await database.close();
});

describe('the runs that count for a station, per window (e2e)', () => {
  it('counts only the runs that count for their station, the same runs the station insights count', async () => {
    await ranAt(ago(30));
    await ranAt(ago(29), { supersededAt: ago(28) });
    await ranAt(ago(27), { leftOut: 'refused' });
    await ranAt(ago(26), { leftOut: 'setup' });
    await ranAt(ago(5));
    await ranAt(ago(4), { leftOut: 'infrastructure' });
    await ranAt(ago(3), { leftOut: 'cancelled' });
    await ranAt(ago(2), { stationId: 'station_review' });
    await ranAt(ago(50));

    const counts = new DrizzleStationRunCounts(new DrizzleContext(database.db));

    expect(
      await counts.between(STATION, [
        { from: ago(48), to: ago(24) },
        { from: ago(24), to: ago(0) },
      ]),
    ).toEqual([2, 1]);
    expect(await counts.between(STATION, [])).toEqual([]);
    expect(
      await counts.between('station_none', [{ from: ago(48), to: ago(0) }]),
    ).toEqual([0]);
  }, 60_000);
});
