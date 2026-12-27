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
import { firstOf } from '@shared-kernel/domain/item-at';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { DrizzleTaskRepository } from '@work/infrastructure/persistence/drizzle/repositories/task.repository';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { openApp } from './support/app';
import { eventually } from './support/eventually';
import { aDispatch, outcomeOf, RAN_IN, requestedByTask } from './support/runs';
import * as schema from './support/schema';
import { insertStations } from './support/stations';
import { createTeam } from './support/team';

const MINUTE = 60_000;
const NOW = Date.now();

const ago = (minutes: number) => new Date(NOW - minutes * MINUTE);

describe('the runs of a station that is deleted (e2e)', () => {
  let app: INestApplication;
  let db: DrizzleDatabase;
  let team: Awaited<ReturnType<typeof createTeam>>;

  // A run of the station that cost this much and has ended. Nobody has heard of its end yet.
  const ranAt = async (stationId: string, cost: number): Promise<string> => {
    const runId = randomUUID();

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

  const hearsOfTheEnd = async (runId: string, stationId: string) => {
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

      const open = await db
        .select()
        .from(schema.eventDelivery)
        .innerJoin(
          schema.eventOutbox,
          eq(schema.eventOutbox.id, schema.eventDelivery.eventId),
        )
        .where(
          eq(schema.eventDelivery.subscriber, 'insights.record-ended-run'),
        );

      return open.every(({ event_delivery }) => event_delivery.deliveredAt);
    }, 30_000);
  };

  beforeAll(async () => {
    app = await openApp();
    db = app.get(DRIZZLE);
    team = await createTeam(
      db,
      app.get(DrizzleTaskRepository),
      `deleted-${randomUUID().slice(0, 8)}`,
    );
  }, 60_000);

  afterAll(async () => {
    await app.close();
  });

  it('count for the team and the line, also when the station went before their end was heard', async () => {
    const [kept, deleted] = [randomUUID(), randomUUID()];
    await insertStations(
      db,
      [kept, deleted].map((id, at) => ({
        id,
        workspaceId: team.workspaceId.value,
        lineId: team.line.id.value,
        key: `build-${at}`,
        name: `Build ${at}`,
        position: 2 + at,
      })),
    );
    const atKept = await ranAt(kept, 1);
    const atDeleted = await ranAt(deleted, 2);

    // No task is at the station, so a person may delete it.
    await app
      .get<StationDeletionGuardPort>(STATION_DELETION_GUARD)
      .release([StationId.of(deleted)]);
    await db.delete(schema.station).where(eq(schema.station.id, deleted));

    await hearsOfTheEnd(atKept, kept);
    await hearsOfTheEnd(atDeleted, deleted);

    const { current } = await costCountsIn(db, {
      workspaceId: team.workspaceId,
      teamId: team.teamId,
      period: InsightsPeriod.of('7d', new Date()),
    });
    const ofLine = await app
      .get<LineRunSpendPort>(LINE_RUN_SPEND)
      .between(team.line.id.value, ago(60), new Date());
    const record = firstOf(
      await db
        .select()
        .from(schema.runRecord)
        .where(eq(schema.runRecord.runId, atDeleted)),
    );

    expect({
      team: current.spend?.amount,
      line: firstOf(ofLine)?.amount,
      record: {
        cost: Number(record?.harnessCost),
        line: record?.lineId,
        station: record?.stationId,
        ending: record?.ending,
      },
    }).toEqual({
      team: 3,
      line: 3,
      record: {
        cost: 2,
        line: team.line.id.value,
        station: deleted,
        ending: 'completed',
      },
    });
  }, 60_000);
});
