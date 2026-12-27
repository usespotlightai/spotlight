import { randomUUID } from 'node:crypto';

import {
  LINE_RUN_SPEND,
  type LineRunSpendPort,
} from '@insights/application/ports/line-run-spend.port';
import { InsightsPeriod } from '@insights/domain/value-objects/insights-period.vo';
import { costCountsIn } from '@insights/infrastructure/persistence/drizzle/readers/insights/cost-counts.sql';
import {
  STATION_DELETION_GUARD,
  type StationDeletionGuardPort,
} from '@lines/application/ports/station-deletion-guard.port';
import type { INestApplication } from '@nestjs/common';
import { EventDelivery } from '@platform/events/event-delivery';
import { EventOutbox } from '@platform/events/event-outbox';
import type { DrizzleDatabase } from '@platform/persistence/drizzle/drizzle.client';
import { DRIZZLE } from '@platform/persistence/drizzle/drizzle.constants';
import {
  DISPATCH_ENDED,
  type DispatchEndedIntegrationEvent,
} from '@shared-kernel/application/integration-events/dispatch-ended.integration-event';
import {
  RUN_USAGE_RECORDED,
  type RunUsageRecordedIntegrationEvent,
} from '@shared-kernel/application/integration-events/run-usage-recorded.integration-event';
import {
  TEAM_DELETED,
  type TeamDeletedIntegrationEvent,
} from '@shared-kernel/application/integration-events/team-deleted.integration-event';
import { firstOf } from '@shared-kernel/domain/item-at';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { CONTENT_HASH } from '@work/application/ports/content-hash.port';
import { STATION_RUN_READER } from '@work/application/ports/station-run-reader.port';
import { StationRuns } from '@work/application/services/station-runs.service';
import { DISPATCH_REPOSITORY } from '@work/domain/repositories/dispatch.repository';
import type { StationConfigParts } from '@work/domain/value-objects/station-config.vo';
import { DrizzleTaskRepository } from '@work/infrastructure/persistence/drizzle/repositories/task.repository';
import { eq, inArray, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { openApp } from './support/app';
import { eventually } from './support/eventually';
import { silentLogger } from './support/logger';
import {
  aDispatch,
  aTrial,
  outcomeOf,
  RAN_IN,
  requestedByTask,
} from './support/runs';
import * as schema from './support/schema';
import { insertStations } from './support/stations';
import { createTeam } from './support/team';

const MINUTE = 60_000;
const NOW = Date.now();

const ago = (minutes: number) => new Date(NOW - minutes * MINUTE);

type Team = Awaited<ReturnType<typeof createTeam>>;

interface Ran {
  readonly team: Team;
  readonly stationId: string;
  readonly cost: number;
  readonly lineId?: string | null;
  readonly orderedFor?: string | null;
  /** How many minutes ago it was ordered. */
  readonly ordered?: number;
  /** What it was ordered for: its line passed the task on, a person asked for it, or a replay tries it. */
  readonly as?: 'line' | 'person' | 'trial';
}

const CONFIG: StationConfigParts = {
  prompt: 'Build it',
  harness: 'codex',
  model: 'gpt-5',
  effort: 'high',
  profile: null,
  image: null,
  repositories: [],
  skills: [],
  tools: [],
  decisions: false,
  memories: false,
  memoryFiles: [],
};
const FINGERPRINT = 'a'.repeat(64);

// Whoever hears of an ended run on the way to the figures, the alerts and the replays.
const HEARERS = [
  'insights.record-ended-run',
  'insights.watch-station-after-run',
  'replays.keep-replay-set-of-station',
];

// Fires on the first run that costs more than half a dollar.
const DEAR_RUN = {
  measure: 'cost_per_run' as const,
  risesBy: null,
  above: 0.5,
  fallsBy: null,
  below: null,
  over: 1,
};

describe('the runs of a station that is deleted (e2e)', () => {
  let app: INestApplication;
  let db: DrizzleDatabase;

  const aTeam = (): Promise<Team> =>
    createTeam(
      db,
      app.get(DrizzleTaskRepository),
      `deleted-${randomUUID().slice(0, 8)}`,
    );

  // As a saved line has them: positions without a gap, the completed station last.
  const renumbered = async (): Promise<void> => {
    await db.execute(sql`
      update station set position = placed.at - 1
      from (
        select id, row_number() over (
          partition by line_id order by kind = 'completed', position
        ) as at from station
      ) as placed
      where placed.id = station.id
    `);
  };

  const stationsOn = async (
    team: Team,
    lineId: string,
    count: number,
  ): Promise<string[]> => {
    const ids = Array.from({ length: count }, () => randomUUID());

    await insertStations(
      db,
      ids.map((id, at) => ({
        id,
        workspaceId: team.workspaceId.value,
        lineId,
        key: `build-${at}`,
        name: `Build ${at}`,
        position: 10 + at,
        alerts: [DEAR_RUN],
      })),
    );
    await renumbered();

    return ids;
  };

  const secondLineOf = async (team: Team): Promise<string> => {
    const id = randomUUID();

    await db.insert(schema.line).values({
      id,
      workspaceId: team.workspaceId.value,
      teamId: team.teamId.value,
      key: 'second',
      name: 'Second',
    });

    return id;
  };

  // As a person deletes it: no task is at the station, and both rows go in one step.
  const deleted = async (...stationIds: string[]): Promise<void> => {
    await app
      .get<StationDeletionGuardPort>(STATION_DELETION_GUARD)
      .release(stationIds.map((each) => StationId.of(each)));
    await db
      .delete(schema.station)
      .where(inArray(schema.station.id, stationIds));
    await renumbered();
  };

  // A run of the station that cost this much and has ended. Nobody has heard of its end yet.
  const ranAt = async (ran: Ran): Promise<string> => {
    const { team, stationId, cost, as = 'line' } = ran;
    const runId = randomUUID();
    const orderedAt = ago(ran.ordered ?? 15);

    await db.insert(schema.run).values({
      id: runId,
      workspaceId: team.workspaceId.value,
      harness: 'dev',
      lineId: ran.lineId === undefined ? team.line.id.value : ran.lineId,
      ...requestedByTask(team.list.id.value, { teamId: team.teamId.value }),
      state: 'completed',
      ...outcomeOf('completed'),
      spec: {
        command: { executable: 'sh', args: [] },
        briefing: 'do the thing',
        handover: { options: [], noteLimit: 0 },
        resume: {},
      },
      createdAt: orderedAt,
      ranIn: RAN_IN,
      startedAt: ago(14),
      firstStartedAt: ago(14),
      queuedMs: MINUTE,
      runningMs: 4 * MINUTE,
      endedAt: ago(10),
    });
    const dispatched = {
      runId,
      workspaceId: team.workspaceId.value,
      teamId: team.teamId.value,
      taskId: team.list.id.value,
      stationId,
      fingerprint: FINGERPRINT,
      config: CONFIG,
      orderedAt,
      endedAt: ago(10),
    };

    await db.insert(schema.dispatch).values({
      ...(as === 'trial'
        ? aTrial({ ...dispatched, basedOn: randomUUID() })
        : { ...aDispatch(dispatched), driver: as }),
      ...(ran.orderedFor === undefined ? {} : { teamId: ran.orderedFor }),
    });

    const used: RunUsageRecordedIntegrationEvent = {
      kind: RUN_USAGE_RECORDED,
      runId,
      workspaceId: team.workspaceId.value,
      requester: {
        owner: 'work',
        kind: 'task',
        id: team.list.id.value,
        token: '0',
        team: team.teamId.value,
      },
      listed: true,
      attempt: 1,
      usage: {
        known: true,
        ms: MINUTE,
        steps: 20,
        errors: 0,
        changedLines: 0,
        contextTokens: 8_000,
        contextWindow: null,
        contextOverflowed: false,
        harnessCost: cost,
        harnessCurrency: 'USD',
        spentCosts: [{ amount: cost, currency: 'USD' }],
        unpricedCalls: 0,
        inputTokens: null,
        outputTokens: null,
        cacheReadTokens: null,
        cacheWriteTokens: null,
        servers: [],
        skillsRead: [],
        metered: { calls: 0, inputTokens: 0, outputTokens: 0, cost: null },
      },
    };

    await app.get(EventOutbox).record([used]);

    return runId;
  };

  const hearsOfTheEnd = async (
    team: Team,
    runId: string,
    stationId: string,
  ): Promise<void> => {
    const ended: DispatchEndedIntegrationEvent = {
      kind: DISPATCH_ENDED,
      runId,
      workspaceId: team.workspaceId.value,
      taskId: team.list.id.value,
      stationId,
      driver: 'line',
      handsOver: true,
      outcome: 'completed',
      failure: null,
      stopped: false,
    };

    await app.get(EventOutbox).record([ended]);
    await eventually(async () => {
      await app.get(EventDelivery).drain(2_000);

      const heard = await db
        .select()
        .from(schema.eventDelivery)
        .where(inArray(schema.eventDelivery.subscriber, HEARERS));
      const records = await db.select().from(schema.runRecord);

      // The watch hears of each recorded end only after it is recorded.
      return (
        heard.every((each) => each.deliveredAt) &&
        heard.filter((each) => each.subscriber === HEARERS[1]).length >=
          records.filter((each) => each.endedAt).length
      );
    }, 30_000);
  };

  const spentBy = async (
    team: Team,
    lineId = team.line.id.value,
  ): Promise<{ team: number | undefined; line: number | undefined }> => {
    const { current } = await costCountsIn(db, {
      workspaceId: team.workspaceId,
      teamId: team.teamId,
      period: InsightsPeriod.of('7d', new Date()),
    });
    const ofLine = await app
      .get<LineRunSpendPort>(LINE_RUN_SPEND)
      .between(lineId, ago(60), new Date());

    return { team: current.spend?.amount, line: firstOf(ofLine)?.amount };
  };

  const recordOf = async (runId: string) => {
    const record = firstOf(
      await db
        .select()
        .from(schema.runRecord)
        .where(eq(schema.runRecord.runId, runId)),
    );

    return {
      cost: Number(record?.harnessCost),
      line: record?.lineId,
      station: record?.stationId,
      ending: record?.ending,
      endedAt: record?.endedAt,
      runNumber: record?.runNumber,
      fingerprint: record?.fingerprint,
      agentFingerprint: record?.agentFingerprint,
      model: record?.model,
    };
  };

  beforeAll(async () => {
    app = await openApp();
    db = app.get(DRIZZLE);
  }, 60_000);

  afterAll(async () => {
    await app.close();
  });

  it('count for the team and the line, also when the station went before their end was heard', async () => {
    const team = await aTeam();
    const [kept = '', gone = ''] = await stationsOn(
      team,
      team.line.id.value,
      2,
    );
    const atKept = await ranAt({ team, stationId: kept, cost: 1 });
    const atGone = await ranAt({ team, stationId: gone, cost: 2 });

    await deleted(gone);
    await hearsOfTheEnd(team, atKept, kept);
    await hearsOfTheEnd(team, atGone, gone);

    expect({
      ...(await spentBy(team)),
      record: await recordOf(atGone),
    }).toMatchObject({
      team: 3,
      line: 3,
      record: {
        cost: 2,
        line: team.line.id.value,
        station: gone,
        ending: 'completed',
      },
    });
  }, 60_000);

  it('keep the config they ran on, their number at the station and when they ended', async () => {
    const team = await aTeam();
    const [kept = '', gone = ''] = await stationsOn(
      team,
      team.line.id.value,
      2,
    );
    const elsewhere = await ranAt({
      team,
      stationId: kept,
      cost: 1,
      ordered: 40,
    });
    await ranAt({ team, stationId: gone, cost: 1, ordered: 30 });
    const again = await ranAt({ team, stationId: gone, cost: 2, ordered: 20 });

    await deleted(gone);
    await hearsOfTheEnd(team, elsewhere, kept);
    await hearsOfTheEnd(team, again, gone);

    const atKept = await recordOf(elsewhere);

    // The run at the other station came first, and does not count.
    expect(atKept.runNumber).toBe(1);
    expect(atKept.agentFingerprint).toMatch(/^[0-9a-f]{64}$/);
    expect(await recordOf(again)).toMatchObject({
      station: gone,
      endedAt: ago(10),
      runNumber: 2,
      fingerprint: FINGERPRINT,
      agentFingerprint: atKept.agentFingerprint,
      model: 'gpt-5',
    });
  }, 60_000);

  it('count for nobody once their team is deleted', async () => {
    const team = await aTeam();
    const [gone = ''] = await stationsOn(team, team.line.id.value, 1);
    const runId = await ranAt({ team, stationId: gone, cost: 2 });

    await deleted(gone);
    const teamDeleted: TeamDeletedIntegrationEvent = {
      kind: TEAM_DELETED,
      workspaceId: team.workspaceId.value,
      teamId: team.teamId.value,
      key: team.slug,
    };
    await app.get(EventOutbox).record([teamDeleted]);
    await eventually(async () => {
      await app.get(EventDelivery).drain(2_000);

      return (
        (
          await db
            .select()
            .from(schema.deletedTeam)
            .where(eq(schema.deletedTeam.teamId, team.teamId.value))
        ).length > 0
      );
    }, 30_000);
    await hearsOfTheEnd(team, runId, gone);

    expect(await spentBy(team)).toEqual({ team: undefined, line: undefined });
    expect((await recordOf(runId)).ending).toBeUndefined();
  }, 60_000);

  it('count for the team and the line that is deleted whole', async () => {
    const team = await aTeam();
    const lineId = await secondLineOf(team);
    const stations = await stationsOn(team, lineId, 2);
    const [one = '', other = ''] = stations;
    const atOne = await ranAt({ team, stationId: one, cost: 1, lineId });
    const atOther = await ranAt({ team, stationId: other, cost: 2, lineId });

    await deleted(...stations);
    await db.delete(schema.line).where(eq(schema.line.id, lineId));
    await hearsOfTheEnd(team, atOne, one);
    await hearsOfTheEnd(team, atOther, other);

    expect(await spentBy(team, lineId)).toEqual({ team: 3, line: 3 });
    expect((await spentBy(team)).line).toBeUndefined();
  }, 60_000);

  it('count once when their end is heard twice, before and after the station went or only after', async () => {
    const team = await aTeam();
    const [before = '', after = ''] = await stationsOn(
      team,
      team.line.id.value,
      2,
    );
    const heardBefore = await ranAt({ team, stationId: before, cost: 1 });
    const heardAfter = await ranAt({ team, stationId: after, cost: 2 });

    await hearsOfTheEnd(team, heardBefore, before);
    const first = await recordOf(heardBefore);

    await deleted(before, after);
    await hearsOfTheEnd(team, heardBefore, before);
    await hearsOfTheEnd(team, heardAfter, after);
    await hearsOfTheEnd(team, heardAfter, after);

    expect(await spentBy(team)).toEqual({ team: 3, line: 3 });
    expect(await recordOf(heardBefore)).toEqual(first);
  }, 90_000);

  it('raise no alert and start no replay set at the station that went, while one still there does both', async () => {
    const team = await aTeam();
    const [kept = '', gone = ''] = await stationsOn(
      team,
      team.line.id.value,
      2,
    );
    const atKept = await ranAt({ team, stationId: kept, cost: 1 });
    const atGone = await ranAt({ team, stationId: gone, cost: 2 });

    await deleted(gone);
    await hearsOfTheEnd(team, atKept, kept);
    await hearsOfTheEnd(team, atGone, gone);

    const alerts = await db
      .select()
      .from(schema.stationAlert)
      .where(inArray(schema.stationAlert.stationId, [kept, gone]));
    const sets = await db
      .select()
      .from(schema.replaySet)
      .where(inArray(schema.replaySet.stationId, [kept, gone]));

    expect((await recordOf(atGone)).ending).toBe('completed');
    expect(alerts.map((each) => each.stationId)).toEqual([kept]);
    expect(sets.map((each) => each.stationId)).toEqual([kept]);
  }, 60_000);

  describe('as Work reads them', () => {
    const warn = vi.fn();
    const read = (runId: string) => {
      warn.mockClear();

      return new StationRuns(
        app.get(STATION_RUN_READER),
        app.get(DISPATCH_REPOSITORY),
        app.get(CONTENT_HASH),
        { ...silentLogger, warn },
      ).ended(runId);
    };

    it('are where their station is while it is there, whatever they were ordered with', async () => {
      const team = await aTeam();
      const [kept = ''] = await stationsOn(team, team.line.id.value, 1);
      const elsewhere = await ranAt({
        team,
        stationId: kept,
        cost: 1,
        lineId: randomUUID(),
        orderedFor: randomUUID(),
      });
      const unnamed = await ranAt({
        team,
        stationId: kept,
        cost: 1,
        lineId: null,
        orderedFor: null,
      });

      for (const runId of [elsewhere, unnamed]) {
        expect(await read(runId)).toMatchObject({
          teamId: team.teamId.value,
          lineId: team.line.id.value,
          stationId: kept,
        });
        expect(warn).not.toHaveBeenCalled();
      }
    });

    it.each(['person', 'trial'] as const)(
      'are no run of the line when they are of a %s, also at a deleted station',
      async (as) => {
        const team = await aTeam();
        const [kept = '', gone = ''] = await stationsOn(
          team,
          team.line.id.value,
          2,
        );
        const atKept = await ranAt({ team, stationId: kept, cost: 1, as });
        const atGone = await ranAt({ team, stationId: gone, cost: 1, as });

        await deleted(gone);

        expect(await read(atKept)).toBeNull();
        expect(await read(atGone)).toBeNull();
        expect(warn).not.toHaveBeenCalled();
      },
    );

    it('are left out with a warning when their station went and they name no team or no line', async () => {
      const team = await aTeam();
      const [gone = ''] = await stationsOn(team, team.line.id.value, 1);
      const noLine = await ranAt({
        team,
        stationId: gone,
        cost: 1,
        lineId: null,
      });
      const noTeam = await ranAt({
        team,
        stationId: gone,
        cost: 1,
        orderedFor: null,
      });
      const both = await ranAt({ team, stationId: gone, cost: 1 });

      await deleted(gone);

      for (const runId of [noLine, noTeam]) {
        expect(await read(runId)).toBeNull();
        expect(warn).toHaveBeenCalledExactlyOnceWith(
          { runId, stationId: gone },
          expect.stringContaining('no team or no line'),
        );
      }

      expect(await read(both)).toMatchObject({
        teamId: team.teamId.value,
        lineId: team.line.id.value,
        stationId: gone,
      });
      expect(warn).not.toHaveBeenCalled();
    });
  });
});
