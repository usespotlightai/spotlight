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
  searchedAt,
  team,
  tenTasks,
} from './support/search-flow';

openSearchFlow(undefined, { SPOTLIGHT_REPLAY_CALIBRATION: 'refuse' });

const calibrationPath = () =>
  `/api/teams/${team.teamId.value}/stations/${BUILD}/calibration`;

const requests = (): StationSearchRequestsPort =>
  app.get<StationSearchRequestsPort>(STATION_SEARCH_REQUESTS);

const asked = (
  name: string,
  patternTasks: readonly Original[],
): StationSearchRequest => ({
  workspaceId: team.workspaceId.value,
  teamId: team.teamId.value,
  lineId: DELIVERY,
  stationId: BUILD,
  requester: null,
  name,
  hypothesis: 'The runs at this station call bash, which the harness lacks.',
  pattern: {
    code: '{"mode":"failing-tool-call","failure":"f"}',
    shows: 'The run calls bash, and the call fails with: No such tool',
    gate: 'yes',
    proof: 'replay',
    unusedSkills: [],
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
  const entries = await db
    .select({
      position: schema.replayEntry.position,
      original: schema.replayEntry.originalRunId,
      repeat: schema.replayEntry.repeat,
    })
    .from(schema.replayEntry)
    .where(eq(schema.replayEntry.replayId, replayId));

  for (const { position, original, repeat } of entries) {
    const succeeded = succeeds(original, repeat);

    await db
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

  await db
    .update(schema.replay)
    .set({
      state: 'finished',
      endedAt: new Date(),
      version: sql`${schema.replay.version} + 1`,
    })
    .where(eq(schema.replay.id, replayId));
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

    await endReplay(measuring, nearlyCalibrated(tenTasks));
    await createSet([...tenTasks, ...others]);

    const name = `pattern-${randomUUID()}`;
    const patternTasks = tenTasks.slice(0, 3);

    const waiting = await requests().request(asked(name, patternTasks));

    expect(waiting.outcome === 'refused' ? waiting.reason : '').toContain(
      'Spotlight searches once it ends',
    );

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
