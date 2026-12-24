import { randomUUID } from 'node:crypto';

import { AssistSessions } from '@assist/application/services/assist-sessions.service';
import { SearchMonths } from '@replays/application/services/search-months.service';
import { SearchPolicy } from '@replays/domain/value-objects/search-policy.vo';
import {
  STATION_ALERT_FIRED,
  type StationAlertFiredIntegrationEvent,
} from '@shared-kernel/application/integration-events/station-alert-fired.integration-event';
import { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import { and, eq, like } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';

import { autoSearched } from './support/app';
import {
  activeSearchAt,
  dueNow,
  policyAt,
  scheduleOf,
} from './support/auto-searches';
import { eventually } from './support/eventually';
import * as schema from './support/schema';
import {
  anOriginal,
  app,
  BUILD,
  createSet,
  db,
  DELIVERY,
  delivered,
  deliveredTo,
  drained,
  fiveTasks,
  openSearchFlow,
  POLISH,
  replayEnded,
  searchedAt,
  searchOf,
  startSearch,
  team,
  tenTasks,
  turnedOff,
  WITHIN,
} from './support/search-flow';

openSearchFlow();

const HOUR_MS = 60 * 60 * 1000;

const committed = async (monthlyCeiling: number): Promise<number> =>
  (
    await app.get(SearchMonths).of(
      LineId.of(DELIVERY),
      SearchPolicy.of({
        enabled: true,
        monthlyCeiling,
        currency: 'USD',
        ceiling: 20,
        periodMilliseconds: HOUR_MS,
        onAlert: true,
        cooldownMilliseconds: HOUR_MS,
        agent: null,
        iterations: 1,
        repeats: null,
        objective: null,
        requestsPerDay: 3,
      }),
      new Date(),
    )
  ).tally.search.amount;

const counted = async () => ({
  searches: (await db.select().from(schema.replaySearch)).length,
  searchReplays: (await db.select().from(schema.replay)).filter(
    (each) => each.searchId !== null,
  ).length,
});

describe('searches Spotlight starts on its own', () => {
  it('skips a set with too few tasks at no cost, and records why', async () => {
    const few = [];
    for (let each = 0; each < 3; each += 1) {
      few.push(await anOriginal());
    }
    await createSet(few);
    await policyAt(searchedAt(), { iterations: 1, ceiling: 20 });

    const before = await counted();

    await dueNow(searchedAt());
    await autoSearched(app);
    await dueNow(searchedAt());
    await autoSearched(app);

    expect(await counted()).toEqual(before);
    expect((await scheduleOf(searchedAt()))?.lastSkipReason).toBe(
      'set-too-small',
    );

    const schedule = await scheduleOf(searchedAt());

    expect(schedule?.lastStartedAt).toBeNull();
    expect(schedule?.checkAfter.getTime()).toBeGreaterThan(
      Date.now() + 23 * HOUR_MS,
    );
  }, 120_000);

  it('starts one search across two stations of a line when the monthly ceiling fits only one, however the ticks overlap', async () => {
    const polished = [];
    for (let each = 0; each < 5; each += 1) {
      polished.push(await anOriginal(POLISH));
    }
    await createSet(fiveTasks);
    await createSet(polished, POLISH);
    await policyAt(
      searchedAt(),
      { iterations: 1, ceiling: 20 },
      { monthlyCeiling: 30 },
    );
    await policyAt(
      searchedAt(POLISH),
      { iterations: 1, ceiling: 20 },
      { monthlyCeiling: 30 },
    );
    await dueNow(searchedAt(), { lastStartedAt: null });
    await dueNow(searchedAt(POLISH), { lastStartedAt: null });

    await Promise.all([autoSearched(app), autoSearched(app)]);

    const started = [
      await activeSearchAt(searchedAt()),
      await activeSearchAt(searchedAt(POLISH)),
    ].filter((each) => each !== undefined);

    expect(started).toHaveLength(1);
    expect(
      [
        (await scheduleOf(searchedAt()))?.lastSkipReason,
        (await scheduleOf(searchedAt(POLISH)))?.lastSkipReason,
      ].filter((each) => each !== null),
    ).toEqual(['monthly-ceiling']);

    await turnedOff(started[0]?.id);
  }, 120_000);

  it('starts exactly one search when an alert fires on a station that is also due on schedule', async () => {
    await createSet(fiveTasks);
    await policyAt(searchedAt(), { iterations: 1, ceiling: 20 });
    await dueNow(searchedAt(), { lastStartedAt: null });
    const fired: StationAlertFiredIntegrationEvent = {
      kind: STATION_ALERT_FIRED,
      alertId: randomUUID(),
      workspaceId: team.workspaceId.value,
      teamId: team.teamId.value,
      stationId: BUILD,
    };

    await delivered(fired);

    await Promise.all([autoSearched(app), autoSearched(app)]);

    const active = (await db.select().from(schema.replaySearch)).filter(
      (each) =>
        each.stationId === BUILD &&
        ['seeding', 'searching', 'holding-out'].includes(each.state),
    );

    expect(active.map((each) => each.trigger)).toEqual(['alert']);

    await turnedOff(active[0]?.id);
  }, 120_000);

  it('starts a search when a station alert fires, once the cooldown ended, before the period ends', async () => {
    await createSet(fiveTasks);
    await policyAt(searchedAt(), { iterations: 1, ceiling: 20 });
    await dueNow(searchedAt(), {
      lastStartedAt: new Date(Date.now() - 2 * HOUR_MS),
    });
    await autoSearched(app);

    expect(await activeSearchAt(searchedAt())).toBeUndefined();

    const fired: StationAlertFiredIntegrationEvent = {
      kind: STATION_ALERT_FIRED,
      alertId: randomUUID(),
      workspaceId: team.workspaceId.value,
      teamId: team.teamId.value,
      stationId: BUILD,
    };

    await delivered(fired);

    const alerted = await scheduleOf(searchedAt());

    expect(alerted?.alertPendingSince).not.toBeNull();
    expect(alerted?.checkAfter.getTime()).toBeLessThanOrEqual(Date.now());

    await autoSearched(app);

    const started = await activeSearchAt(searchedAt());

    if (started === undefined) {
      throw new Error('expected an active search');
    }

    expect(started.trigger).toBe('alert');
    expect((await scheduleOf(searchedAt()))?.alertPendingSince).toBeNull();
    expect((await searchOf(started.id)).trigger).toBe('alert');

    await turnedOff(started.id);
  }, 120_000);

  it('never holds out a task that an earlier automatic search of the station searched on', async () => {
    await createSet(tenTasks);

    const first = await startSearch({ iterations: 1, ceiling: 20 });
    const firstRead = await searchOf(first.id);

    await turnedOff(first.id);

    const second = await startSearch({ iterations: 1, ceiling: 20 });
    const secondRead = await searchOf(second.id);
    const searchedFirst = new Set(
      firstRead.split.searched.map((each) => each.taskId),
    );

    expect(secondRead.split.heldOut.length).toBeGreaterThanOrEqual(2);
    expect(
      secondRead.split.heldOut.filter((each) => searchedFirst.has(each.taskId)),
    ).toEqual([]);
    expect((await scheduleOf(searchedAt()))?.searchedTasks).toEqual(
      expect.arrayContaining([
        ...searchedFirst,
        ...secondRead.split.searched.map((each) => each.taskId),
      ]),
    );

    await turnedOff(second.id);
  }, 120_000);

  it('stops starting searches once one more could pass the monthly ceiling of the line', async () => {
    await createSet(fiveTasks);

    const spending = await startSearch({ iterations: 1, ceiling: 20 });

    await drained(() => ({ score: 4, cost: 0.1 }));
    expect(await replayEnded(spending.seedReplayId)).toBe('finished');
    await eventually(
      () =>
        deliveredTo(
          'replays.record-search-replay-ended',
          'replayId',
          spending.seedReplayId,
        ),
      WITHIN,
    );
    await turnedOff(spending.id);

    await policyAt(
      searchedAt(),
      { iterations: 1, ceiling: 20 },
      { monthlyCeiling: 20 },
    );
    await dueNow(searchedAt(), { lastStartedAt: null });

    const before = await counted();

    await autoSearched(app);

    expect(await counted()).toEqual(before);
    expect((await scheduleOf(searchedAt()))?.lastSkipReason).toBe(
      'monthly-ceiling',
    );
    expect((await scheduleOf(searchedAt()))?.checkAfter.getUTCDate()).toBe(1);
  }, 120_000);

  it('counts what judging a search’s runs cost against the month of the line, from the cost the judge session reports (DOP-14)', async () => {
    await createSet(fiveTasks);

    const spending = await startSearch({ iterations: 1, ceiling: 20 });

    await drained(() => ({ score: 4, cost: 0.1 }));
    expect(await replayEnded(spending.seedReplayId)).toBe('finished');
    await turnedOff(spending.id);

    const judgedRun = (
      await db
        .select({ runId: schema.replayEntry.runId })
        .from(schema.replayEntry)
        .where(eq(schema.replayEntry.replayId, spending.seedReplayId))
    ).find((each) => each.runId !== null)?.runId;

    if (judgedRun === undefined || judgedRun === null) {
      throw new Error('the seed ran no run to judge');
    }

    // The month holds the second judgings that are still out until their verdicts come.
    await eventually(
      async () =>
        (await db.$count(
          schema.changeJudging,
          and(
            eq(schema.changeJudging.attempt, 2),
            eq(schema.changeJudging.pending, true),
          ),
        )) === 0 || null,
      WITHIN,
    );

    const before = await committed(1_000);
    const sessionRun = randomUUID();

    await db.insert(schema.assistSession).values({
      id: randomUUID(),
      workspaceId: team.workspaceId.value,
      purpose: 'replays.change-judge',
      key: `change-judging:${judgedRun}:1:1`,
      basedOnRunId: judgedRun,
      runId: sessionRun,
      resultSchema: {},
      status: 'ordered',
      orderedAt: new Date(),
    });
    await app.get(AssistSessions).usageRecorded({
      runId: sessionRun,
      call: {
        inputTokens: 100,
        outputTokens: 10,
        cost: { amount: 7, currency: 'USD' },
      },
    });

    const judgedSpend = await eventually(
      async () =>
        (
          await db
            .select()
            .from(schema.searchJudgeSpend)
            .where(eq(schema.searchJudgeSpend.searchId, spending.id))
        )[0] ?? null,
      WITHIN,
    );

    expect(judgedSpend.amount).toBe(7);
    expect((await committed(1_000)) - before).toBeCloseTo(7, 6);

    // Without its judging the next search would fit; with it, it does not. Readiness sizes the month, so the ceiling must pay for the plan (about 92 USD).
    await policyAt(
      searchedAt(),
      { iterations: 1, ceiling: 100 },
      { monthlyCeiling: Math.ceil(before + 100) + 1 },
    );
    await dueNow(searchedAt(), { lastStartedAt: null });
    await autoSearched(app);

    expect((await scheduleOf(searchedAt()))?.lastSkipReason).toBe(
      'monthly-ceiling',
    );
  }, 120_000);

  it('tells the team once a month when its searches commit four fifths of the month’s search ceiling (DOP-14)', async () => {
    await createSet(fiveTasks);
    await db
      .update(schema.lineSearchBudget)
      .set({ warned: false })
      .where(eq(schema.lineSearchBudget.lineId, DELIVERY));

    const spent = await committed(1_000);
    // The search ceiling pays for judging its runs too (R10-21): an earlier test judged a run for 7 USD, so it needs about 92 USD.
    const monthlyCeiling = Math.ceil((spent + 100) / 0.9);
    const advised = () =>
      db
        .select()
        .from(schema.notice)
        .where(
          and(
            eq(schema.notice.teamId, team.teamId.value),
            like(schema.notice.subject, '%month nearly spent%'),
          ),
        );

    await policyAt(
      searchedAt(),
      { iterations: 1, ceiling: 100 },
      { monthlyCeiling },
    );
    await dueNow(searchedAt(), { lastStartedAt: null });
    await autoSearched(app);

    const started = await activeSearchAt(searchedAt());

    expect(started).toBeDefined();

    const notice = await eventually(
      async () => (await advised())[0] ?? null,
      WITHIN,
    );

    expect(notice.headline).toMatch(
      /^The searches of the line committed \d+% of this month's search ceiling$/,
    );
    expect(notice.points.join(' ')).toContain(
      `of ${monthlyCeiling.toFixed(2)} USD`,
    );
    expect(notice.points.join(' ')).toContain(
      'raise monthly_ceiling in the search block of the line in Terraform',
    );
    expect(
      (
        await db
          .select({ warned: schema.lineSearchBudget.warned })
          .from(schema.lineSearchBudget)
          .where(eq(schema.lineSearchBudget.lineId, DELIVERY))
      ).map((each) => each.warned),
    ).toContain(true);

    if (started) {
      await turnedOff(started.id);
    }
    expect(await advised()).toHaveLength(1);
  }, 120_000);
});
