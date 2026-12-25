import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { CorrectionRetractions } from '@maintenance/application/services/correction-retractions.service';
import {
  CORRECTIONS,
  type CorrectionRepository,
} from '@maintenance/domain/repositories/correction.repository';
import type { INestApplication } from '@nestjs/common';
import { EventSubscribers } from '@platform/events/event-subscribers';
import type { DrizzleDatabase } from '@platform/persistence/drizzle/drizzle.client';
import { DRIZZLE } from '@platform/persistence/drizzle/drizzle.constants';
import { JudgeOwnWork } from '@replays/application/services/judge-own-work.service';
import { RefreshReplaySets } from '@replays/application/services/refresh-replay-sets.service';
import { ReplaySetViews } from '@replays/application/services/replay-set-views.service';
import { UncorrectedRuns } from '@replays/application/services/uncorrected-runs.service';
import { ReplayEnded } from '@replays/domain/events/replay-ended.event';
import { ChangeJudgingVersionConflictError } from '@replays/domain/exceptions/change-judging-version-conflict.error';
import { OwnWorkJudgmentVersionConflictError } from '@replays/domain/exceptions/own-work-judgment-version-conflict.error';
import { StationCalibrationVersionConflictError } from '@replays/domain/exceptions/station-calibration-version-conflict.error';
import { JudgeVerdict } from '@replays/domain/value-objects/judge-verdict.vo';
import { ReplayId } from '@replays/domain/value-objects/replay-id.vo';
import { DrizzleOwnWorkJudgmentRepository } from '@replays/infrastructure/persistence/drizzle/repositories/own-work-judgment.repository';
import { DrizzleReplaySetRepository } from '@replays/infrastructure/persistence/drizzle/repositories/replay-set.repository';
import { DrizzleReplayRepository } from '@replays/infrastructure/persistence/drizzle/repositories/replay.repository';
import { anOutboxRecord } from '@shared-kernel/application/ports/domain-event-subscriber.fake-spec';
import { firstOf } from '@shared-kernel/domain/item-at';
import { present } from '@shared-kernel/domain/present.fake-spec';
import { Repository } from '@shared-kernel/domain/value-objects/repository.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { BriefedTask } from '@work/domain/value-objects/briefed-task.vo';
import { DrizzleTaskRepository } from '@work/infrastructure/persistence/drizzle/repositories/task.repository';
import { and, eq, inArray, isNull, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import {
  decidedByAPerson,
  journaledChange,
  sentBackWithANote,
} from './support/accepted-runs';
import { openApp, served, TEST_USER_HEADER } from './support/app';
import { bodyOf } from './support/body';
import { insertRuns } from './support/ended-runs';
import { keptSet, runEnded } from './support/kept-sets';
import { aDispatch, requestedByTask } from './support/runs';
import * as schema from './support/schema';
import { insertStations } from './support/stations';
import { createTeam } from './support/team';

const DELIVERY = randomUUID();
const BUILD = randomUUID();
const REBUILD = randomUUID();
const REVIEWED = randomUUID();
const STRICT = randomUUID();
const FULL = randomUUID();
const NEWEST_BACK = randomUUID();
const MOSTLY_BACK = randomUUID();
const REPLIED = randomUUID();
const REBASED = randomUUID();
const BEFORE_KEYS = randomUUID();
const COMMIT = '4f7c2a9e1b3d5f8a0c6e2b4d7f9a1c3e5b8d0f2a';
const TOKEN_HEADER = 'spotlight-workspace-token';

let app: INestApplication;
let db: DrizzleDatabase;
let team: Awaited<ReturnType<typeof createTeam>>;
let planToken: string;

const taskOf = new Map<string, string>();

const http = () => served(app);

const calibrationPath = (stationId = BUILD) =>
  `/api/teams/${team.teamId.value}/stations/${stationId}/calibration`;

const bearing = (token: string) => ({
  get: (path: string) =>
    http().get(path).set('Authorization', `Bearer ${token}`),
  post: (path: string) =>
    http()
      .post(path)
      .set('Authorization', `Bearer ${token}`)
      .set('Spotlight-Client', 'cli/1.2.3')
      .send({}),
});

const aTask = async (stationId = BUILD): Promise<string> => {
  const taskId = randomUUID();
  const at = new Date();

  await db.insert(schema.task).values({
    id: taskId,
    branch: `feat/test-${taskId}`,
    openedFrom: 'person',
    workspaceId: team.workspaceId.value,
    stationId,
    title: `Drain queue ${taskId.slice(0, 4)}`,
    description: 'It stalls on restart.',
    originStationId: stationId,
    createdById: team.owner.value,
    assigneeId: team.owner.value,
    finishedAt: at,
    workingCopyReleasedAt: at,
  });

  return taskId;
};

// `runNumber` above 1 is a later round at the station: a send-back, rebase or retry.
const aRun = async (
  taskId: string,
  accepted: boolean | 'passed-on',
  at = new Date(),
  { stationId = BUILD, runNumber = 1 } = {},
): Promise<string> => {
  const runId = randomUUID();
  const archiveId = randomUUID();

  await insertRuns(db, {
    id: runId,
    workspaceId: team.workspaceId.value,
    ...requestedByTask(taskId, { teamId: team.teamId.value }),
    harness: 'claude-code',
    state: 'completed',
    exitCode: 0,
    endedAt: at,
    spec: {
      checkouts: [
        {
          remote: 'spotlight:repository',
          path: 'api',
          branch: `feat/test-${taskId}`,
        },
      ],
      command: { executable: 'claude-agent-acp', args: [] },
      briefing: 'Drain the queue.',
      handover: { options: ['ship', 'review'], noteLimit: 0 },
      resume: {},
      startingPoint: true,
    },
    startedFromArchiveId: archiveId,
    startedFromCheckouts: [{ path: 'api', commit: COMMIT }],
    startedFromAttempt: 1,
    startedFromAt: at,
  });
  await db.insert(schema.dispatch).values(
    aDispatch({
      runId,
      workspaceId: team.workspaceId.value,
      taskId,
      stationId,
      briefedTask: BriefedTask.of({
        stationId: StationId.of(stationId),
        title: 'Drain the queue',
        description: 'It stalls on restart.',
        reviewing: null,
        attachments: [],
        notes: [],
        openReviewComments: [],
      }).parts,
      orderedAt: at,
      endedAt: at,
    }),
  );
  await db.insert(schema.workingCopyArchive).values({
    id: archiveId,
    workspaceId: team.workspaceId.value,
    workingCopyKey: `work/task-${taskId}`,
    grantedToRunId: runId,
    size: 1_024,
    sha256: 'a'.repeat(64),
    grantedAt: at,
    completedAt: at,
  });
  await journaledChange(db, runId);
  taskOf.set(runId, taskId);

  const decided = {
    workspaceId: team.workspaceId,
    teamId: team.teamId,
    lineId: DELIVERY,
    stationId,
    taskId,
    runId,
  };

  await decidedByAPerson(
    app,
    decided,
    accepted === 'passed-on' ? accepted : accepted ? 'accepted' : 'sent-back',
    at,
    runNumber,
  );

  if (accepted === false) {
    await sentBackWithANote(db, decided, at);
  }

  return runId;
};

const correctedBy = async (
  runId: string,
  source: 'review-comment' | 'message' | 'agent-review',
  verdict: 'none' | 'pattern' | null = null,
  stationId = BUILD,
  outsideCause: 'base-moved' | null = null,
) => {
  await db.insert(schema.correction).values({
    id: randomUUID(),
    workspaceId: team.workspaceId.value,
    teamId: team.teamId.value,
    lineId: DELIVERY,
    stationId,
    taskId: present(taskOf.get(runId)),
    runId,
    source,
    key: `note:${randomUUID()}`,
    text: 'This needs a test that fails without the change.',
    notePosition: 1,
    authorId: source === 'agent-review' ? null : team.owner.value,
    at: new Date(),
    outsideCause,
    verdict,
    patterns:
      verdict === 'pattern'
        ? [
            {
              key: 'untested-change',
              summary: 'Changes land without a test that fails without them.',
              type: 'station',
            },
          ]
        : null,
  });
};

// Every replay of a corrected task fails, as the judge compares it with the corrected change.
const endReplay = async (replayId: string, failing: ReadonlySet<string>) => {
  // The judge's verdict on the work each first run people sent back handed over, while the replay runs: it fails what
  // failing names (R11-P3-18).
  const judgingOwnWork = app.get(JudgeOwnWork);

  // The replay's start asked for it in the background too: one of the two asks finds the other's judgments.
  await judgingOwnWork
    .replayStarted(ReplayId.of(replayId))
    .catch(async (error: unknown) => {
      if (
        !(error instanceof OwnWorkJudgmentVersionConflictError) &&
        !(error instanceof ChangeJudgingVersionConflictError)
      ) {
        throw error;
      }
      await judgingOwnWork.replayStarted(ReplayId.of(replayId));
    });
  for (const judgment of await app
    .get(DrizzleOwnWorkJudgmentRepository)
    .ofReplays([ReplayId.of(replayId)])) {
    if (judgment.isPending) {
      await judgingOwnWork.judged(
        judgment.original,
        JudgeVerdict.of({
          reference: !failing.has(judgment.original.value),
          claimResults: [],
          claims: [],
          passThreshold: 1,
          model: 'stub/judge',
          reasons: [],
          guidance: null,
        }),
      );
    }
  }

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
      })
      .from(schema.replayEntry)
      .where(eq(schema.replayEntry.replayId, replayId));

    for (const { position, original } of entries) {
      const scored = !failing.has(original);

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
              claimResults: [true, scored],
              claims: ['Does the task.', 'Adds a test.'],
              passThreshold: 1,
              model: 'stub/judge',
              reasons: [],
              guidance: null,
            },
            unjudged: null,
          },
          succeeded: scored,
          reasons: scored
            ? []
            : [
                {
                  code: 'judge-failed',
                  detail: 'no test',
                  steps: [],
                  hunks: [],
                },
              ],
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

  const recording = () =>
    present(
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

  // Verdicts delivered in the background may record the reading at the same moment; delivery tries again, as here.
  for (let attempt = 1; ; attempt += 1) {
    try {
      await recording();
      return;
    } catch (error) {
      if (
        !(error instanceof StationCalibrationVersionConflictError) ||
        attempt === 5
      ) {
        throw error;
      }
    }
  }
};

beforeAll(async () => {
  app = await openApp(undefined, {
    env: { SPOTLIGHT_REPLAY_CALIBRATION: 'refuse' },
  });
  db = app.get(DRIZZLE);
  team = await createTeam(
    db,
    app.get(DrizzleTaskRepository),
    `corrected-${randomUUID().slice(0, 8)}`,
  );

  await db.insert(schema.line).values({
    id: DELIVERY,
    workspaceId: team.workspaceId.value,
    teamId: team.teamId.value,
    key: 'delivery',
    name: 'Delivery',
    replayCheck: {
      maxRegressions: 0,
      ceiling: 20,
      currency: 'USD',
      minGain: 0.05,
    },
  });
  await db.insert(schema.lineRepository).values({
    lineId: DELIVERY,
    repository: Repository.of('acme/api').value,
    setup: 'npm ci',
  });
  await insertStations(db, [
    {
      id: randomUUID(),
      workspaceId: team.workspaceId.value,
      lineId: DELIVERY,
      key: 'backlog',
      name: 'Backlog',
      position: 0,
      kind: 'backlog',
    },
    {
      id: BUILD,
      workspaceId: team.workspaceId.value,
      lineId: DELIVERY,
      key: 'build',
      name: 'Build',
      position: 1,
      kind: 'work',
      harness: 'claude-code',
      agentPrompt: 'Build it.',
      check: 'npm test',
      diffs: true,
    },
    {
      id: REBUILD,
      workspaceId: team.workspaceId.value,
      lineId: DELIVERY,
      key: 'rebuild',
      name: 'Rebuild',
      position: 2,
      kind: 'work',
      harness: 'claude-code',
      agentPrompt: 'Build it again.',
      check: 'npm test',
      diffs: true,
    },
    ...[
      { id: REVIEWED, key: 'reviewed', name: 'Reviewed' },
      { id: STRICT, key: 'strict', name: 'Strict' },
      { id: FULL, key: 'full', name: 'Full' },
      { id: NEWEST_BACK, key: 'newest-back', name: 'Newest back' },
      { id: MOSTLY_BACK, key: 'mostly-back', name: 'Mostly back' },
      { id: REPLIED, key: 'replied', name: 'Replied' },
      { id: REBASED, key: 'rebased', name: 'Rebased' },
      { id: BEFORE_KEYS, key: 'before-keys', name: 'Before keys' },
    ].map((each, at) => ({
      ...each,
      workspaceId: team.workspaceId.value,
      lineId: DELIVERY,
      position: 3 + at,
      kind: 'work' as const,
      harness: 'claude-code',
      agentPrompt: 'Build it.',
      check: 'npm test',
      diffs: true,
    })),
    {
      id: randomUUID(),
      workspaceId: team.workspaceId.value,
      lineId: DELIVERY,
      key: 'completed',
      name: 'Completed',
      position: 11,
      kind: 'completed',
    },
  ]);

  const issued = await http()
    .post(`/api/v1/resources/workspaces/${team.workspaceId.value}/tokens`)
    .set(TEST_USER_HEADER, team.owner.value)
    .set('Idempotency-Key', randomUUID())
    .send({ name: 'corrected-plan', scopes: ['plan'] });

  planToken = issued.headers[TOKEN_HEADER];
}, 60_000);

afterAll(async () => {
  await app.close();
});

describe('a calibration of a station whose tasks people correct (DOP-56)', () => {
  const uncorrected: string[] = [];
  const corrected: string[] = [];

  it('tracks live on the tasks accepted as their run left the work, though every corrected task fails on replay', async () => {
    for (let at = 0; at < 10; at += 1) {
      uncorrected.push(await aRun(await aTask(), true));
    }

    const thanked = await aRun(await aTask(), true);

    await correctedBy(thanked, 'message', 'none');
    uncorrected.push(thanked);

    // Sent back after the first round: people accepted a later run.
    for (let at = 0; at < 3; at += 1) {
      const task = await aTask();
      const firstRound = await aRun(task, false, new Date(Date.now() - 60_000));

      await aRun(task, true);
      corrected.push(firstRound);
    }
    for (let at = 0; at < 2; at += 1) {
      const commented = await aRun(await aTask(), true);

      await correctedBy(commented, 'review-comment', 'pattern');
      corrected.push(commented);
    }

    await keptSet(
      app,
      { workspaceId: team.workspaceId.value, stationId: BUILD },
      [...uncorrected, ...corrected],
    );

    const started = bodyOf<{ measuringReplayId: string }>(
      await bearing(planToken).post(calibrationPath()).expect(201),
    );

    await endReplay(present(started.measuringReplayId), new Set(corrected));

    const read = bodyOf<{
      status: string;
      reading: Record<string, unknown>;
    }>(await bearing(planToken).get(calibrationPath()).expect(200));

    expect(read.status).toBe('tracks-live');
    expect(read.reading).toMatchObject({
      runs: 22,
      succeeded: 22,
      success: 1,
      uncorrectedTasks: 11,
      pairedTasks: 16,
      discordantTasks: 0,
      passRule: { matchedRuns: 22 },
    });
  }, 180_000);

  it('takes newly corrected tasks off the accepted side once a calibration measures again, and judges on the sent-back side only work with another accepted change to compare with (DOP-61, R11-P3-18)', async () => {
    await correctedBy(present(uncorrected[0]), 'review-comment', 'pattern');
    await correctedBy(present(uncorrected[1]), 'message', 'pattern');

    const started = bodyOf<{ measuringReplayId: string }>(
      await bearing(planToken).post(calibrationPath()).expect(201),
    );

    await endReplay(
      present(started.measuringReplayId),
      new Set([...corrected, present(uncorrected[0]), present(uncorrected[1])]),
    );

    const read = bodyOf<{
      status: string;
      sidesRead: string[];
      reading: Record<string, unknown>;
    }>(await bearing(planToken).get(calibrationPath()).expect(200));

    expect(read).toMatchObject({
      status: 'tracks-live',
      sidesRead: ['accepted'],
      // Both calibrations are read together (DOP-77). Each judged the work of the 3 tasks people accepted a later run of, read once each on its newest verdict;
      // a task people corrected but accepted as its run left it has no other change to judge its work against, and the
      // first calibration's replays of the newly corrected tasks passed, but a replay never reads that side (R11-P3-18).
      reading: {
        uncorrectedTasks: 9,
        sentBackTasks: 3,
        sentBackRuns: 3,
        sentBackSucceeded: 0,
        sentBackMeasure: 'own-work',
        pairedTasks: 32,
      },
    });

    // Each task pairs once per reading, but counts once toward the minimum and A/A's sampling error (DOP-78).
    const stored = await db
      .select({ distinct: schema.stationCalibration.distinctPairedTasks })
      .from(schema.stationCalibration)
      .where(eq(schema.stationCalibration.stationId, BUILD));

    expect(stored).toEqual([{ distinct: 16 }]);
  }, 180_000);

  it('reads its reading again from the verdicts it has once the team retracts a correction it counted, and once they undo that (R11-P3-26)', async () => {
    const corrections = app.get<CorrectionRepository>(CORRECTIONS);
    const retractions = app.get(CorrectionRetractions);
    const [faulting] = (
      await corrections.ofTask(
        TaskId.of(present(taskOf.get(present(uncorrected[0])))),
      )
    ).filter((each) => each.faultsItsRun);
    // The reading kept for the station, as its panel shows it once no replay has ended since.
    const reading = async () =>
      firstOf(
        await db
          .select({
            uncorrectedTasks: schema.stationCalibration.uncorrectedTasks,
            sentBackTasks: schema.stationCalibration.sentBackTasks,
          })
          .from(schema.stationCalibration)
          .where(eq(schema.stationCalibration.stationId, BUILD)),
      );

    // Verdicts and replay ends delivered in the background read it too; none is left to, so only the retraction reads it again.
    const calibrationsRecorded = async () =>
      (
        await db
          .select({ id: schema.eventDelivery.eventId })
          .from(schema.eventDelivery)
          .where(
            and(
              inArray(schema.eventDelivery.subscriber, [
                'replays.record-replay-calibration',
                'replays.record-calibration-after-own-work-judged',
              ]),
              isNull(schema.eventDelivery.deliveredAt),
            ),
          )
      ).length;

    await expect.poll(calibrationsRecorded, { timeout: 30_000 }).toBe(0);
    expect(await reading()).toEqual({ uncorrectedTasks: 9, sentBackTasks: 3 });

    await retractions.retract(present(faulting), team.owner);

    // Delivered in the background, the retraction reads the reading again: the task is back on the side people
    // accepted. Nothing was replayed or judged again, so the sent-back side's verdicts stand (R11-P3-18).
    await expect
      .poll(reading, { timeout: 30_000 })
      .toMatchObject({ uncorrectedTasks: 10, sentBackTasks: 3 });

    const retracted = (await corrections.ofTask(present(faulting).taskId)).find(
      (each) => each.id.equals(present(faulting).id),
    );

    await retractions.restore(present(retracted), team.owner);

    await expect
      .poll(reading, { timeout: 30_000 })
      .toMatchObject({ uncorrectedTasks: 9, sentBackTasks: 3 });
  }, 180_000);
});

describe('a replay set of a station that sends tasks round again (DOP-60)', () => {
  const minutesAgo = (minutes: number) =>
    new Date(Date.now() - minutes * 60_000);
  const firstRuns: string[] = [];
  const acceptedRounds: string[] = [];

  it('keeps the station’s first run of each task, never the send-back or rebase round people accepted', async () => {
    for (let at = 0; at < 3; at += 1) {
      const task = await aTask(REBUILD);

      firstRuns.push(
        await aRun(task, false, minutesAgo(30), { stationId: REBUILD }),
      );
      await aRun(task, false, minutesAgo(20), {
        stationId: REBUILD,
        runNumber: 2,
      });
      acceptedRounds.push(
        await aRun(task, true, minutesAgo(10), {
          stationId: REBUILD,
          runNumber: 3,
        }),
      );
    }

    await runEnded(app, {
      workspaceId: team.workspaceId.value,
      stationId: REBUILD,
    });
    const set = present(
      await app
        .get(DrizzleReplaySetRepository)
        .ofStation(StationId.of(REBUILD)),
    );

    expect(await app.get(RefreshReplaySets).refreshBefore(set.id)).toBe(true);

    const refreshed = present(
      await app.get(DrizzleReplaySetRepository).find(set.id),
    );

    expect(refreshed.runs.map((each) => each.value).sort()).toEqual(
      [...firstRuns].sort(),
    );
  }, 120_000);

  it('reads neither figure on the later rounds an older set still holds', async () => {
    const accepted: string[] = [];

    for (let at = 0; at < 10; at += 1) {
      accepted.push(
        await aRun(await aTask(REBUILD), true, new Date(), {
          stationId: REBUILD,
        }),
      );
    }

    await keptSet(
      app,
      { workspaceId: team.workspaceId.value, stationId: REBUILD },
      [...accepted, ...acceptedRounds],
    );

    const started = bodyOf<{ measuringReplayId: string }>(
      await bearing(planToken).post(calibrationPath(REBUILD)).expect(201),
    );

    await endReplay(
      present(started.measuringReplayId),
      new Set(acceptedRounds),
    );

    const read = bodyOf<{
      status: string;
      reading: Record<string, unknown>;
    }>(await bearing(planToken).get(calibrationPath(REBUILD)).expect(200));

    expect(read.status).toBe('tracks-live');
    expect(read.reading).toMatchObject({
      runs: 20,
      succeeded: 20,
      success: 1,
      uncorrectedTasks: 10,
      pairedTasks: 10,
      discordantTasks: 0,
    });
  }, 180_000);
});

describe('a replay set full of runs people accepted (R10-20)', () => {
  const minutesAgo = (minutes: number) =>
    new Date(Date.now() - minutes * 60_000);

  it('gives up its oldest accepted runs for first runs people sent back', async () => {
    const accepted: string[] = [];

    for (let at = 0; at < 30; at += 1) {
      accepted.push(
        await aRun(await aTask(FULL), true, minutesAgo(200 - at), {
          stationId: FULL,
        }),
      );
    }

    await runEnded(app, {
      workspaceId: team.workspaceId.value,
      stationId: FULL,
    });
    const sets = app.get(DrizzleReplaySetRepository);
    const set = present(await sets.ofStation(StationId.of(FULL)));

    await app.get(RefreshReplaySets).refreshBefore(set.id);
    expect(present(await sets.find(set.id)).runs).toHaveLength(30);

    const sentBack: string[] = [];

    for (let at = 0; at < 3; at += 1) {
      const task = await aTask(FULL);

      sentBack.push(
        await aRun(task, false, minutesAgo(30), { stationId: FULL }),
      );
      await aRun(task, true, minutesAgo(10), {
        stationId: FULL,
        runNumber: 2,
      });
    }

    expect(await app.get(RefreshReplaySets).refreshBefore(set.id)).toBe(true);

    const runs = present(await sets.find(set.id)).runs.map(
      (each) => each.value,
    );

    expect(runs).toHaveLength(30);
    expect(runs).toEqual(expect.arrayContaining(sentBack));
    expect(runs.filter((each) => accepted.slice(0, 3).includes(each))).toEqual(
      [],
    );
    expect(runs).toEqual(expect.arrayContaining(accepted.slice(3)));
  }, 240_000);
});

describe('a first run people corrected by reply after it asked (R10-18)', () => {
  // The run asked, a person replied, and the same run went on and asked again.
  const wentOnAfterAReply = async (): Promise<string> => {
    const taskId = await aTask(REPLIED);
    const runId = await aRun(taskId, true, new Date(), { stationId: REPLIED });
    const note = (position: number, kind: 'asked' | 'answered') => ({
      taskId,
      position,
      station: 'Replied',
      stationId: REPLIED,
      body: kind === 'asked' ? 'Here is the review.' : 'Name one real risk.',
      at: new Date(),
      ...(kind === 'asked'
        ? { voice: 'station' as const, runId }
        : { voice: 'person' as const, authorId: team.owner.value }),
      kind,
    });

    await db
      .insert(schema.taskNote)
      .values([note(0, 'asked'), note(1, 'answered'), note(2, 'asked')]);

    return runId;
  };

  it('keeps it on the sent-back side when the reply corrected it, and leaves it out when the reply only answered it', async () => {
    const corrected = await wentOnAfterAReply();
    const answered = await wentOnAfterAReply();
    const unread = await wentOnAfterAReply();
    const accepted = await aRun(await aTask(REPLIED), true, new Date(), {
      stationId: REPLIED,
    });

    await correctedBy(corrected, 'message', 'pattern', REPLIED);
    await correctedBy(answered, 'message', 'none', REPLIED);
    await correctedBy(unread, 'message', null, REPLIED);
    await runEnded(app, {
      workspaceId: team.workspaceId.value,
      stationId: REPLIED,
    });

    const sets = app.get(DrizzleReplaySetRepository);
    const set = present(await sets.ofStation(StationId.of(REPLIED)));

    await app.get(RefreshReplaySets).refreshBefore(set.id);

    const runs = present(await sets.find(set.id)).runs.map(
      (each) => each.value,
    );

    expect(runs).toEqual(expect.arrayContaining([corrected, accepted]));
    expect(runs).not.toContain(answered);
    expect(runs).not.toContain(unread);

    const sides = await app
      .get(UncorrectedRuns)
      .among([RunId.of(corrected), RunId.of(accepted)]);

    expect([...sides.sentBack]).toEqual([corrected]);
    expect([...sides.uncorrected]).toEqual([accepted]);
  }, 120_000);
});

describe('a station whose tasks go round again only to rebase onto a moved base (R11-P3-13)', () => {
  const minutesAgo = (minutes: number) =>
    new Date(Date.now() - minutes * 60_000);

  it('keeps the first run on the accepted side when no round after it was faulted for its work', async () => {
    const rebased = await aTask(REBASED);
    const first = await aRun(rebased, 'passed-on', minutesAgo(90), {
      stationId: REBASED,
    });

    for (let round = 2; round <= 6; round += 1) {
      const rebase = await aRun(
        rebased,
        'passed-on',
        minutesAgo(90 - round * 10),
        {
          stationId: REBASED,
          runNumber: round,
        },
      );

      if (round === 2) {
        await correctedBy(rebase, 'agent-review', 'pattern', REBASED);
      }
    }
    await aRun(rebased, true, minutesAgo(5), {
      stationId: REBASED,
      runNumber: 7,
    });

    const conflicted = await aTask(REBASED);
    const conflictedFirst = await aRun(
      conflicted,
      'passed-on',
      minutesAgo(60),
      {
        stationId: REBASED,
      },
    );

    await correctedBy(
      conflictedFirst,
      'agent-review',
      'none',
      REBASED,
      'base-moved',
    );
    await aRun(conflicted, true, minutesAgo(4), {
      stationId: REBASED,
      runNumber: 2,
    });

    const faulted = await aTask(REBASED);
    const faultedFirst = await aRun(faulted, 'passed-on', minutesAgo(50), {
      stationId: REBASED,
    });

    await correctedBy(faultedFirst, 'review-comment', 'pattern', REBASED);
    await aRun(faulted, true, minutesAgo(3), {
      stationId: REBASED,
      runNumber: 2,
    });

    const sides = await app
      .get(UncorrectedRuns)
      .among([first, conflictedFirst, faultedFirst].map(RunId.of));

    expect([...sides.uncorrected].sort()).toEqual(
      [first, conflictedFirst].sort(),
    );
    expect([...sides.sentBack]).toEqual([faultedFirst]);
  }, 120_000);
});

describe('a calibration that its ceiling may stop early (R10-22)', () => {
  const minutesAgo = (minutes: number) =>
    new Date(Date.now() - minutes * 60_000);

  it('replays the newest first runs, those people sent back, before the accepted ones', async () => {
    const accepted: string[] = [];
    const sentBack: string[] = [];

    for (let at = 0; at < 10; at += 1) {
      accepted.push(
        await aRun(await aTask(NEWEST_BACK), true, minutesAgo(200 - at), {
          stationId: NEWEST_BACK,
        }),
      );
    }
    for (let at = 0; at < 5; at += 1) {
      const task = await aTask(NEWEST_BACK);

      sentBack.push(
        await aRun(task, false, minutesAgo(30), { stationId: NEWEST_BACK }),
      );
      await aRun(task, true, minutesAgo(10), {
        stationId: NEWEST_BACK,
        runNumber: 2,
      });
    }

    // Kept at once, the set's own order is by run id, so the sent-back runs fall anywhere in it.
    await keptSet(
      app,
      { workspaceId: team.workspaceId.value, stationId: NEWEST_BACK },
      [...accepted, ...sentBack],
    );

    const started = bodyOf<{ measuringReplayId: string }>(
      await bearing(planToken).post(calibrationPath(NEWEST_BACK)).expect(201),
    );
    const replay = present(
      await app
        .get(DrizzleReplayRepository)
        .find(ReplayId.of(present(started.measuringReplayId))),
    );

    const originals = replay.originals.map((each) => each.value);

    expect(originals.slice(0, 5).sort()).toEqual([...sentBack].sort());
    expect(originals.slice(5).sort()).toEqual([...accepted].sort());
  }, 180_000);

  it('replays the first runs people accepted first when the set holds fewer of them than of those sent back', async () => {
    const accepted: string[] = [];
    const sentBack: string[] = [];

    for (let at = 0; at < 10; at += 1) {
      const task = await aTask(MOSTLY_BACK);

      sentBack.push(
        await aRun(task, false, minutesAgo(200 - at), {
          stationId: MOSTLY_BACK,
        }),
      );
      await aRun(task, true, minutesAgo(100 - at), {
        stationId: MOSTLY_BACK,
        runNumber: 2,
      });
    }
    for (let at = 0; at < 5; at += 1) {
      accepted.push(
        await aRun(await aTask(MOSTLY_BACK), true, minutesAgo(30 - at), {
          stationId: MOSTLY_BACK,
        }),
      );
    }

    await keptSet(
      app,
      { workspaceId: team.workspaceId.value, stationId: MOSTLY_BACK },
      [...sentBack, ...accepted],
    );

    const started = bodyOf<{ measuringReplayId: string }>(
      await bearing(planToken).post(calibrationPath(MOSTLY_BACK)).expect(201),
    );
    const replay = present(
      await app
        .get(DrizzleReplayRepository)
        .find(ReplayId.of(present(started.measuringReplayId))),
    );

    const originals = replay.originals.map((each) => each.value);

    expect(originals.slice(0, 5).sort()).toEqual([...accepted].sort());
    expect(originals.slice(5).sort()).toEqual([...sentBack].sort());
  }, 180_000);
});

describe('a calibration both ways: replays should pass what people accepted and fail what they sent back (DOP-61)', () => {
  const minutesAgo = (minutes: number) =>
    new Date(Date.now() - minutes * 60_000);

  it('calibrates a station whose first runs people mostly send back, once the judge fails the work they sent back', async () => {
    const accepted: string[] = [];
    const sentBack: string[] = [];

    for (let at = 0; at < 3; at += 1) {
      accepted.push(
        await aRun(await aTask(REVIEWED), true, new Date(), {
          stationId: REVIEWED,
        }),
      );
    }
    for (let at = 0; at < 9; at += 1) {
      const task = await aTask(REVIEWED);

      sentBack.push(
        await aRun(task, false, minutesAgo(30), { stationId: REVIEWED }),
      );
      await aRun(task, true, minutesAgo(10), {
        stationId: REVIEWED,
        runNumber: 2,
      });
    }

    await keptSet(
      app,
      { workspaceId: team.workspaceId.value, stationId: REVIEWED },
      [...accepted, ...sentBack],
    );

    const started = bodyOf<{ measuringReplayId: string }>(
      await bearing(planToken).post(calibrationPath(REVIEWED)).expect(201),
    );

    await endReplay(present(started.measuringReplayId), new Set(sentBack));

    const read = bodyOf<{
      status: string;
      sidesRead: string[];
      reading: Record<string, unknown>;
    }>(await bearing(planToken).get(calibrationPath(REVIEWED)).expect(200));

    expect(read).toMatchObject({
      status: 'tracks-live',
      sidesRead: ['sent-back'],
      reading: {
        runs: 6,
        succeeded: 6,
        uncorrectedTasks: 3,
        sentBackRuns: 9,
        sentBackSucceeded: 0,
        sentBackSuccess: 0,
        sentBackTasks: 9,
        sentBackMeasure: 'own-work',
        pairedTasks: 12,
        discordantTasks: 0,
      },
    });
  }, 180_000);

  it('reads off live when the judge fails work people accepted, and names the claim that may be stricter than the team', async () => {
    const accepted: string[] = [];

    for (let at = 0; at < 10; at += 1) {
      accepted.push(
        await aRun(await aTask(STRICT), true, new Date(), {
          stationId: STRICT,
        }),
      );
    }

    await keptSet(
      app,
      { workspaceId: team.workspaceId.value, stationId: STRICT },
      accepted,
    );

    const started = bodyOf<{ measuringReplayId: string }>(
      await bearing(planToken).post(calibrationPath(STRICT)).expect(201),
    );

    await endReplay(
      present(started.measuringReplayId),
      new Set(accepted.slice(0, 6)),
    );

    const read = bodyOf<{
      status: string;
      shortfalls: string[];
      reading: Record<string, unknown>;
    }>(await bearing(planToken).get(calibrationPath(STRICT)).expect(200));

    expect(read).toMatchObject({
      status: 'off-live',
      shortfalls: ['success'],
      reading: {
        runs: 20,
        succeeded: 8,
        missedClaims: [{ claim: 'Adds a test.', failed: 12 }],
      },
    });

    const searchable = bodyOf<{
      reasons: readonly { kind: string; reason: string; todo: string }[];
    }>(
      await bearing(planToken)
        .get(`/api/teams/${team.teamId.value}/stations/${STRICT}/searchability`)
        .expect(200),
    );

    expect(
      searchable.reasons.find((each) => each.kind === 'replay-off-live'),
    ).toMatchObject({
      reason: 'Replays of the live config don’t track live runs.',
      todo: 'The judge fails work people accepted (12 of 20 replays of first runs they accepted as they were; Spotlight needs at least 70% to succeed) — the claim “Adds a test.” (failed in 12) may be stricter than the team. The reading decided on the accepted side alone: no task had a first run people sent back or corrected, and a side needs 5. Please loosen the claims the judge fails on accepted work to what the team accepts, or fix what makes replays fail where live runs passed. Then start a calibration again.',
    });
  }, 180_000);
});

describe('a replay set of runs dispatched before briefed memories were named by key (R11-P3-37)', () => {
  const MIGRATION = readFileSync(
    join(__dirname, '../drizzle/20261212140242_r11_briefed_memories_keyed.sql'),
    'utf8',
  );
  const accepted: string[] = [];

  it('fails to refresh, then waits longer before each retry rather than trying again at once', async () => {
    for (let at = 0; at < 3; at += 1) {
      accepted.push(
        await aRun(await aTask(BEFORE_KEYS), true, new Date(), {
          stationId: BEFORE_KEYS,
        }),
      );
    }
    await runEnded(app, {
      workspaceId: team.workspaceId.value,
      stationId: BEFORE_KEYS,
    });
    // As #1344 left them: a briefed memory named by `handle`.
    await db.execute(sql`
      update ${schema.dispatch}
      set briefed_memories = ${JSON.stringify({
        briefed: [{ id: randomUUID(), handle: 'M-2' }],
        omitted: [],
      })}::jsonb
      where ${schema.dispatch.id} in (${sql.join(
        accepted.map((each) => sql`${each}`),
        sql`, `,
      )})
    `);
    const sets = app.get(DrizzleReplaySetRepository);
    const set = present(await sets.ofStation(StationId.of(BEFORE_KEYS)));

    await expect(
      app.get(RefreshReplaySets).refreshBefore(set.id),
    ).rejects.toThrow(/reading 'trim'/);

    await app.get(RefreshReplaySets).processDue();
    const failed = present(await sets.find(set.id)).failedRefreshes;

    expect(failed?.count).toBe(1);
    expect(present(failed).retryAt.getTime()).toBeGreaterThan(Date.now());
    // The station's replay set says it is not refreshing, so a failure that lasts is never hidden.
    expect(
      (await app.get(ReplaySetViews).of(present(await sets.find(set.id))))
        .refreshRetryAt,
    ).toBe(present(failed).retryAt.toISOString());

    await app.get(RefreshReplaySets).processDue();

    expect(present(await sets.find(set.id)).failedRefreshes).toEqual(failed);
  }, 120_000);

  it('refreshes once its runs are named by key, and forgets its failures', async () => {
    // The migration ran when the payload was still a jsonb.
    await db.execute(
      sql`alter table ${schema.eventOutbox} alter column payload set data type jsonb`,
    );
    await db.execute(sql.raw(MIGRATION));
    const sets = app.get(DrizzleReplaySetRepository);
    const set = present(await sets.ofStation(StationId.of(BEFORE_KEYS)));

    expect(await app.get(RefreshReplaySets).refreshBefore(set.id)).toBe(true);

    const refreshed = present(await sets.find(set.id));

    expect(refreshed.runs.map((each) => each.value).sort()).toEqual(
      [...accepted].sort(),
    );
    expect(refreshed.failedRefreshes).toBeNull();
    expect((await app.get(ReplaySetViews).of(refreshed)).refreshRetryAt).toBe(
      null,
    );
  }, 120_000);
});
