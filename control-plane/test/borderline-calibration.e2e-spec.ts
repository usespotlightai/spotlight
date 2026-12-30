import { randomUUID } from 'node:crypto';

import { EventSubscribers } from '@platform/events/event-subscribers';
import {
  STATION_SEARCH_REQUESTS,
  type StationSearchRequest,
  type StationSearchRequestsPort,
} from '@replays/application/ports/station-search-requests.port';
import { ReplayEnded } from '@replays/domain/events/replay-ended.event';
import { ReplayId } from '@replays/domain/value-objects/replay-id.vo';
import { anOutboxRecord } from '@shared-kernel/application/ports/domain-event-subscriber.fake-spec';
import { firstOf } from '@shared-kernel/domain/item-at';
import { present } from '@shared-kernel/domain/present.fake-spec';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { and, eq, isNotNull, sql } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';

import { activeSearchAt, policyAt } from './support/auto-searches';
import { bodyOf } from './support/body';
import * as schema from './support/schema';
import {
  anOriginal,
  app,
  BUILD,
  createSet,
  DELIVERY,
  db,
  type Original,
  openSearchFlow,
  owner,
  POLISH,
  searchedAt,
  team,
  tenTasks,
} from './support/search-flow';

openSearchFlow(undefined, { SPOTLIGHT_REPLAY_CALIBRATION: 'refuse' });

const calibrationPath = (stationId = BUILD) =>
  `/api/teams/${team.teamId.value}/stations/${stationId}/calibration`;

const searchabilityOf = async (stationId: string) =>
  bodyOf<{
    searchable: boolean;
    calibration: string | null;
    caveat: string | null;
    paused: { replayId: string; todo: string } | null;
  }>(
    await owner()
      .get(
        `/api/teams/${team.teamId.value}/stations/${stationId}/searchability`,
      )
      .expect(200),
  );

const requests = (): StationSearchRequestsPort =>
  app.get<StationSearchRequestsPort>(STATION_SEARCH_REQUESTS);

const asked = (
  name: string,
  patternTasks: readonly Original[],
  stationId = BUILD,
): StationSearchRequest => ({
  workspaceId: team.workspaceId.value,
  teamId: team.teamId.value,
  lineId: DELIVERY,
  stationId,
  requester: null,
  name,
  hypothesis: 'The runs at this station call bash, which the harness lacks.',
  pattern: {
    code: '{"mode":"failing-tool-call","failure":"f"}',
    shows: 'The run calls bash, and the call fails with: No such tool',
    gate: 'yes',
    proof: 'replay',
    unused: [],
    tasks: patternTasks.map((each) => each.taskId),
    runs: patternTasks.map((each) => ({
      runId: each.runId,
      taskId: each.taskId,
    })),
  },
});

// Of each ten tasks, three fail on both replays and one on its first: 13 of 20 runs succeed, one task disagrees.
const nearlyCalibrated = (tasks: readonly Original[]) => {
  const runs = tasks.map((each) => each.runId);

  return (original: string, repeat: number): boolean => {
    const at = runs.indexOf(original) % 10;

    return !(at < 3 || (at === 3 && repeat === 1));
  };
};

const endReplay = async (
  replayId: string,
  succeeds: (original: string, repeat: number) => boolean,
) => {
  await db.transaction(async (tx) => {
    await tx
      .select({ id: schema.replay.id })
      .from(schema.replay)
      .where(eq(schema.replay.id, replayId))
      .for('update');
    const entries = await tx
      .select({
        position: schema.replayEntry.position,
        original: schema.replayEntry.originalRunId,
        repeat: schema.replayEntry.repeat,
      })
      .from(schema.replayEntry)
      .where(eq(schema.replayEntry.replayId, replayId));

    for (const { position, original, repeat } of entries) {
      const succeeded = succeeds(original, repeat);

      await tx
        .update(schema.replayEntry)
        .set({
          runId: randomUUID(),
          queued: true,
          waiting: false,
          occupying: false,
          unconfirmed: false,
          result: 'completed',
          stopped: false,
          asked: false,
          next: 'ship',
          endedAt: new Date(),
          measured: true,
          steps: 10,
          ms: 60_000,
          changedLines: 4,
          harnessCostAmount: 0.25,
          harnessCostCurrency: 'USD',
          checks: { state: 'passed', failedAt: [], why: null },
          judging: {
            verdict: {
              reference: true,
              claimResults: [succeeded],
              claims: ['Does the task.'],
              passThreshold: 1,
              model: 'stub/judge',
              reasons: [],
              guidance: null,
            },
            unjudged: null,
          },
          succeeded,
          reasons: succeeded
            ? []
            : [{ code: 'judge-failed', detail: 'no', steps: [], hunks: [] }],
        })
        .where(
          sql`${schema.replayEntry.replayId} = ${replayId} and ${schema.replayEntry.position} = ${position}`,
        );
    }

    await tx
      .update(schema.replay)
      .set({
        state: 'finished',
        endedAt: new Date(),
        version: sql`${schema.replay.version} + 1`,
      })
      .where(eq(schema.replay.id, replayId));
  });

  await present(
    app.get(EventSubscribers).named('replays.record-replay-calibration'),
  ).handle(
    new ReplayEnded(
      ReplayId.of(replayId),
      WorkspaceId.of(team.workspaceId.value),
      null,
      'finished',
    ),
    anOutboxRecord(),
  );
};

describe('a calibration that misses its bar by less than its sampling error (DOP-49)', () => {
  it('replays the set’s other tasks first, then starts a pattern search with a caveat', async () => {
    await db
      .update(schema.line)
      .set({
        replayCheck: {
          maxRegressions: 0,
          ceiling: 20,
          currency: 'USD',
          minGain: 0.05,
        },
      })
      .where(eq(schema.line.id, DELIVERY));
    await policyAt(searchedAt(), {
      iterations: 1,
      ceiling: 60,
      requestsPerDay: 10,
    });

    const others: Original[] = [];

    while (others.length < 10) {
      others.push(await anOriginal());
    }

    await createSet(tenTasks);

    const measuring = bodyOf<{ measuringReplayId: string }>(
      await owner().post(calibrationPath()).expect(201),
    ).measuringReplayId;

    // DOP-74: a station without a reading says so while its calibration runs.
    expect(await searchabilityOf(BUILD)).toMatchObject({
      searchable: true,
      calibration: 'missing',
      caveat:
        "Not calibrated: no reading shows that replays of the station's live config track what people decided on its first runs, so replay scores may not track live runs. A calibration of the station is reading it now.",
    });

    await endReplay(measuring, nearlyCalibrated(tenTasks));
    await createSet([...tenTasks, ...others]);

    const name = `pattern-${randomUUID()}`;
    const patternTasks = tenTasks.slice(0, 3);

    const waiting = await requests().request(asked(name, patternTasks));

    expect(waiting.outcome === 'refused' ? waiting.reason : '').toContain(
      'Spotlight searches once it ends',
    );
    // DOP-74: a borderline reading keeps its caveat while the replay growing it runs.
    expect(await searchabilityOf(BUILD)).toMatchObject({
      searchable: true,
      calibration: 'borderline',
      caveat:
        'Calibrated with a caveat: the accepted side sits within sampling error of its bar (13 of 20 replays of first runs people accepted succeeded; Spotlight needs at least 70%). A calibration of the station is reading it again now; its replay scores may track live runs less closely than the standard asks.',
    });

    const growth = present(
      firstOf(
        await db
          .select()
          .from(schema.replay)
          .where(
            and(
              eq(schema.replay.stationId, BUILD),
              isNotNull(schema.replay.growsReplayId),
            ),
          ),
      ),
    );

    expect(growth).toMatchObject({
      growsReplayId: measuring,
      repeats: 2,
      liveCandidate: true,
      searchId: null,
    });
    expect([...(growth.runSubset ?? [])].sort()).toEqual(
      others.map((each) => each.runId).sort(),
    );

    // While the growth is paused at its ceiling, the station says that searches wait for it, and what lets them go on.
    const { replayCheck } = present(
      firstOf(
        await db.select().from(schema.line).where(eq(schema.line.id, DELIVERY)),
      ),
    );

    await db
      .update(schema.line)
      .set({
        replayCheck: {
          maxRegressions: 0,
          ceiling: 0.01,
          currency: 'USD',
          minGain: 0.05,
        },
      })
      .where(eq(schema.line.id, DELIVERY));
    // A new version, in one step: a background dispatch that read the growth before would else write its runs back.
    await db.transaction(async (tx) => {
      await tx
        .update(schema.replay)
        .set({
          state: 'paused',
          pausedAt: new Date(),
          version: sql`${schema.replay.version} + 1`,
        })
        .where(eq(schema.replay.id, growth.id));
      // A paused calibration has let go of its runs.
      await tx
        .update(schema.replayEntry)
        .set({
          runId: null,
          queued: false,
          occupying: false,
          unconfirmed: false,
        })
        .where(eq(schema.replayEntry.replayId, growth.id));
    });
    expect(await searchabilityOf(BUILD)).toMatchObject({
      caveat: expect.stringContaining(
        'The calibration that reads it again is paused;',
      ) as unknown,
      paused: {
        replayId: growth.id,
        todo: expect.stringMatching(
          /^Searches at this station wait until this calibration finishes or someone stops it\. It resumes once /,
        ) as unknown,
      },
    });
    await db
      .update(schema.replay)
      .set({
        state: growth.state,
        pausedAt: null,
        version: sql`${schema.replay.version} + 1`,
      })
      .where(eq(schema.replay.id, growth.id));
    await db
      .update(schema.line)
      .set({ replayCheck })
      .where(eq(schema.line.id, DELIVERY));

    await endReplay(growth.id, nearlyCalibrated(others));

    const read = bodyOf<{
      status: string;
      borderlines: unknown[];
      reading: Record<string, unknown>;
    }>(await owner().get(calibrationPath()).expect(200));

    expect(read).toMatchObject({
      status: 'borderline',
      borderlines: [{ figure: 'success', count: 26, of: 40 }],
      reading: {
        replayId: growth.id,
        runs: 40,
        succeeded: 26,
        pairedTasks: 20,
        discordantTasks: 2,
      },
    });

    const caveat =
      'Calibrated with a caveat: the accepted side sits within sampling error of its bar (26 of 40 replays of first runs people accepted succeeded; Spotlight needs at least 70%). Spotlight searches the station anyway; its replay scores may track live runs less closely than the standard asks.';
    const searchability = bodyOf<{ searchable: boolean; caveat: string }>(
      await owner()
        .get(`/api/teams/${team.teamId.value}/stations/${BUILD}/searchability`)
        .expect(200),
    );

    expect(searchability).toMatchObject({ searchable: true, caveat });

    const requested = await requests().request(asked(name, patternTasks));

    expect(requested, JSON.stringify(requested)).toEqual({
      outcome: 'started',
    });
    expect((await activeSearchAt(searchedAt()))?.aim).not.toBeNull();
  }, 180_000);
});

describe('one noise rule, and a judge changed since the last calibration (DOP-72, DOP-73)', () => {
  it('searches a station whose A/A is within sampling error of its bar however much success moves between repeats, then says a changed judge was not calibrated', async () => {
    await policyAt(searchedAt(POLISH), {
      iterations: 1,
      ceiling: 60,
      requestsPerDay: 10,
    });
    // A wide margin, so gate (b) is powered on this small set.
    await db
      .update(schema.line)
      .set({
        search: sql`${schema.line.search} || '{"catastropheMargin": 0.6}'::jsonb`,
      })
      .where(eq(schema.line.id, DELIVERY));

    const tasks: Original[] = [];

    while (tasks.length < 20) {
      tasks.push(await anOriginal(POLISH));
    }

    await createSet(tasks, POLISH);

    const measuring = bodyOf<{ measuringReplayId: string }>(
      await owner().post(calibrationPath(POLISH)).expect(201),
    ).measuringReplayId;
    const runs = tasks.map((each) => each.runId);

    // Five of twenty tasks fail their first replay only: success moves 25 points between repeats, and A/A reads 5 of 20.
    await endReplay(
      measuring,
      (original, repeat) => !(runs.indexOf(original) < 5 && repeat === 1),
    );

    expect(
      bodyOf<{ status: string; borderlines: unknown[] }>(
        await owner().get(calibrationPath(POLISH)).expect(200),
      ),
    ).toMatchObject({
      status: 'borderline',
      borderlines: [{ figure: 'discordance', count: 5, of: 20 }],
    });
    expect(await searchabilityOf(POLISH)).toMatchObject({
      searchable: true,
      caveat: expect.stringMatching(
        /^Calibrated with a caveat: A\/A discordance sits within sampling error of its bar/,
      ) as unknown,
    });

    const requested = await requests().request(
      asked(`pattern-${randomUUID()}`, tasks.slice(10, 13), POLISH),
    );

    expect(requested, JSON.stringify(requested)).toEqual({
      outcome: 'started',
    });

    const [kept] = await db
      .select({ agentFingerprint: schema.stationCalibration.agentFingerprint })
      .from(schema.stationCalibration)
      .where(eq(schema.stationCalibration.stationId, POLISH));

    expect(kept.agentFingerprint).toMatch(/^[0-9a-f]{64}$/);

    await db
      .update(schema.station)
      .set({
        judge: {
          claims: ['Does the task.', 'Updates the docs it changes.'],
          passThreshold: 1,
        },
      })
      .where(eq(schema.station.id, POLISH));

    expect(await searchabilityOf(POLISH)).toMatchObject({
      searchable: true,
      caveat: expect.stringMatching(
        /^Calibrated under the previous judge: the station's judge changed since its last calibration on \d{4}-\d{2}-\d{2}/,
      ) as unknown,
    });
  }, 180_000);
});
