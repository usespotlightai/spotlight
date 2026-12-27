import { randomUUID } from 'node:crypto';
import { setTimeout as waited } from 'node:timers/promises';

import {
  LINE_SETTINGS,
  type LineSettingsPort,
} from '@insights/application/ports/line-settings.port';
import {
  OPEN_ALERT_STATIONS,
  type OpenAlertStationsPort,
} from '@insights/application/ports/open-alert-stations.port';
import { RecheckOpenAlerts } from '@insights/application/services/recheck-open-alerts.service';
import { WatchStations } from '@insights/application/services/watch-stations.service';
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
  CLOCK,
  type ClockPort,
} from '@shared-kernel/application/ports/clock.port';
import {
  LOGGER,
  type LoggerPort,
} from '@shared-kernel/application/ports/logger.port';
import { firstOf, itemAt } from '@shared-kernel/domain/item-at';
import { present } from '@shared-kernel/domain/present.fake-spec';
import { DrizzleTaskRepository } from '@work/infrastructure/persistence/drizzle/repositories/task.repository';
import { eq } from 'drizzle-orm';
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';

import { openApp } from './support/app';
import { insertRuns } from './support/ended-runs';
import { eventually } from './support/eventually';
import { aDispatch, outcomeOf, RAN_IN, requestedByTask } from './support/runs';
import * as schema from './support/schema';
import { insertStations } from './support/stations';
import { createTeam } from './support/team';

const MINUTE = 60_000;

const ago = (minutes: number) => new Date(Date.now() - minutes * MINUTE);

// Every completed run crosses it.
const RULE = {
  measure: 'failed_rate' as const,
  risesBy: null,
  above: null,
  fallsBy: null,
  below: 0.5,
  over: 1,
};

const OPEN = { threshold: RULE.below, resolvedAt: null };

describe('station alerts while the line changes (e2e)', () => {
  let app: INestApplication;
  let db: DrizzleDatabase;
  let team: Awaited<ReturnType<typeof createTeam>>;
  let watched: string;

  const ran = async () => {
    const runId = randomUUID();
    // Read once: a run that started even 1 ms before it first started cannot be read.
    const startedAt = ago(14);

    await insertRuns(db, {
      id: runId,
      workspaceId: team.workspaceId.value,
      harness: 'dev',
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
      startedAt,
      firstStartedAt: startedAt,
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
        stationId: watched,
        fingerprint: 'a'.repeat(64),
        config: {
          prompt: 'Implement the task.',
          harness: 'claude-code',
          model: 'sonnet',
          effort: null,
          profile: null,
          image: null,
          repositories: [],
          skills: [],
          tools: [],
          decisions: false,
          memories: false,
          memoryFiles: [],
        },
        orderedAt: ago(15),
        endedAt: ago(10),
      }),
    );

    const ended: DispatchEndedIntegrationEvent = {
      kind: DISPATCH_ENDED,
      runId,
      workspaceId: team.workspaceId.value,
      taskId: team.list.id.value,
      stationId: watched,
      driver: 'line',
      handsOver: true,
      outcome: 'completed',
      failure: null,
      stopped: false,
    };

    await app.get(EventOutbox).record([ended]);
    await eventually(async () => {
      await app.get(EventDelivery).drain(2_000);

      return firstOf(
        await db
          .select()
          .from(schema.runRecord)
          .where(eq(schema.runRecord.runId, runId)),
      )?.endedAt;
    }, 60_000);
  };

  const setAlerts = (alerts: readonly (typeof RULE)[]) =>
    db
      .update(schema.station)
      .set({ alerts: [...alerts] })
      .where(eq(schema.station.id, watched));

  const removeStation = async () => {
    await db
      .delete(schema.workStation)
      .where(eq(schema.workStation.stationId, watched));
    await db.delete(schema.station).where(eq(schema.station.id, watched));
  };

  const watch = () =>
    app.get(WatchStations).lineChanged({
      lineId: team.line.id.value,
      workspaceId: team.workspaceId.value,
      teamId: team.teamId.value,
      stationIds: [watched],
    });

  // A job of its own each time, because it looks only once an hour.
  const recheckOpenAlerts = () =>
    new RecheckOpenAlerts(
      app.get<OpenAlertStationsPort>(OPEN_ALERT_STATIONS),
      app.get(WatchStations),
      app.get<ClockPort>(CLOCK),
      app.get<LoggerPort>(LOGGER),
    ).processDue();

  const alerts = () =>
    db
      .select({
        threshold: schema.stationAlert.threshold,
        resolvedAt: schema.stationAlert.resolvedAt,
      })
      .from(schema.stationAlert)
      .where(eq(schema.stationAlert.stationId, watched));

  const signal = () => {
    let give = (): void => undefined;
    const given = new Promise<void>((resolve) => {
      give = resolve;
    });

    return { given, give };
  };

  // The next watch reads the rules, and goes on only once it is let go.
  const holdingNextWatch = () => {
    const lines = app.get<LineSettingsPort>(LINE_SETTINGS);
    const read = lines.alertsAt.bind(lines);
    const hasRead = signal();
    const goesOn = signal();

    vi.spyOn(lines, 'alertsAt').mockImplementationOnce(async (stationId) => {
      const rules = await read(stationId);

      hasRead.give();
      await goesOn.given;

      return rules;
    });

    return { hasRead: hasRead.given, letGo: goesOn.give };
  };

  beforeAll(async () => {
    app = await openApp();
    db = app.get(DRIZZLE);
  }, 60_000);

  beforeEach(async () => {
    watched = randomUUID();
    team = await createTeam(
      db,
      app.get(DrizzleTaskRepository),
      `races-${randomUUID().slice(0, 8)}`,
    );
    await db
      .update(schema.station)
      .set({ position: 2 })
      .where(
        eq(schema.station.id, present(itemAt(team.line.stations, 1)).id.value),
      );
    await insertStations(db, {
      id: watched,
      workspaceId: team.workspaceId.value,
      lineId: team.line.id.value,
      key: 'build',
      name: 'Build',
      position: 1,
      alerts: [],
    });
    await ran();
    await setAlerts([RULE]);
  }, 90_000);

  afterEach(() => {
    vi.restoreAllMocks();
  });

  afterAll(async () => {
    await app.close();
  });

  const resolved = {
    threshold: RULE.below,
    resolvedAt: expect.any(Date) as unknown,
  };

  it.each([
    ['ends', 'a rule that is removed', () => setAlerts([]), resolved],
    ['ends', 'a station that is removed', removeStation, resolved],
    [
      'judges by the new limit',
      'a rule that is changed',
      () => setAlerts([{ ...RULE, below: 0.4 }]),
      { threshold: 0.4, resolvedAt: null },
    ],
  ])(
    '%s an alert on %s while a run is checked against it',
    async (_does, _what, change, left) => {
      const { hasRead, letGo } = holdingNextWatch();
      const checking = watch();
      await hasRead;
      await change();
      const changed = watch();
      // Long enough to finish, unless it waits for the other.
      await Promise.race([changed, waited(1_000)]);
      letGo();
      await Promise.all([checking, changed]);

      expect(await alerts()).toEqual([left]);
    },
    30_000,
  );

  it.each([
    ['rule', () => setAlerts([])],
    ['station', removeStation],
  ])(
    'ends an alert that is still open on a removed %s when it rechecks the open ones',
    async (_what, remove) => {
      await watch();
      expect(await alerts()).toEqual([OPEN]);
      await remove();

      await recheckOpenAlerts();

      expect((await alerts())[0]?.resolvedAt).not.toBeNull();
    },
    30_000,
  );

  it('leaves an alert alone on a rule that is still there and still crossed', async () => {
    await watch();
    const before = await db
      .select()
      .from(schema.stationAlert)
      .where(eq(schema.stationAlert.stationId, watched));

    await recheckOpenAlerts();

    expect(before).toHaveLength(1);
    expect(
      await db
        .select()
        .from(schema.stationAlert)
        .where(eq(schema.stationAlert.stationId, watched)),
    ).toEqual(before);
  }, 30_000);

  it('rechecks the other stations when an alert of one cannot be read', async () => {
    await watch();
    await setAlerts([]);
    // Its alert is over a number of runs that no rule can have.
    const unreadable = randomUUID();
    await db.insert(schema.stationAlertState).values({
      stationId: unreadable,
      workspaceId: team.workspaceId.value,
      teamId: team.teamId.value,
      lineId: team.line.id.value,
    });
    await db.insert(schema.stationAlert).values({
      id: randomUUID(),
      stationId: unreadable,
      measure: 'failed_rate',
      condition: 'below',
      threshold: 0.5,
      over: 0,
      value: 0,
      runId: randomUUID(),
      taskId: team.list.id.value,
      firedAt: ago(1),
    });

    try {
      await recheckOpenAlerts();

      expect(await alerts()).toEqual([resolved]);
    } finally {
      await db
        .delete(schema.stationAlertState)
        .where(eq(schema.stationAlertState.stationId, unreadable));
    }
  }, 30_000);
});
