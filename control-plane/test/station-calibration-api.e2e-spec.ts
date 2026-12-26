import { randomUUID } from 'node:crypto';

import type { INestApplication } from '@nestjs/common';
import { EventSubscribers } from '@platform/events/event-subscribers';
import type { DrizzleDatabase } from '@platform/persistence/drizzle/drizzle.client';
import { DRIZZLE } from '@platform/persistence/drizzle/drizzle.constants';
import { OpenConfigPullRequests } from '@replays/application/services/open-config-pull-requests.service';
import { ReplayEnded } from '@replays/domain/events/replay-ended.event';
import { ReplayId } from '@replays/domain/value-objects/replay-id.vo';
import { anOutboxRecord } from '@shared-kernel/application/ports/domain-event-subscriber.fake-spec';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { present } from '@shared-kernel/domain/present.fake-spec';
import { Repository } from '@shared-kernel/domain/value-objects/repository.vo';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import {
  ATTACHMENT_STORE,
  type AttachmentStorePort,
} from '@work/application/ports/attachment-store.port';
import { BriefedTask } from '@work/domain/value-objects/briefed-task.vo';
import { DrizzleTaskRepository } from '@work/infrastructure/persistence/drizzle/repositories/task.repository';
import { and, eq, inArray, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { acceptedByAPerson, journaledChange } from './support/accepted-runs';
import { openApp, served, TEST_USER_HEADER } from './support/app';
import { bodyOf } from './support/body';
import { insertRuns } from './support/ended-runs';
import { eventually } from './support/eventually';
import { whileSaved } from './support/held-saves';
import { keptSet } from './support/kept-sets';
import { aDispatch, requestedByTask } from './support/runs';
import * as schema from './support/schema';
import { insertStations } from './support/stations';
import { createTeam } from './support/team';

const DELIVERY = randomUUID();
const BUILD = randomUUID();
const COMMIT = '4f7c2a9e1b3d5f8a0c6e2b4d7f9a1c3e5b8d0f2a';
const TOKEN_HEADER = 'spotlight-workspace-token';
const TASKS = 10;

const attachmentStore = partial<AttachmentStorePort>({
  received: async () => [],
  stored: async () => true,
  taken: async () => undefined,
  open: async () => ({ bytes: new Uint8Array([1]), contentType: 'image/png' }),
});

let app: INestApplication;
let db: DrizzleDatabase;
let team: Awaited<ReturnType<typeof createTeam>>;
let readToken: string;
let planToken: string;
let openDuePullRequests: () => Promise<void>;

interface CalibrationRead {
  readonly stationId: string;
  readonly setId: string;
  readonly status: string;
  readonly shortfalls: readonly string[];
  readonly reading: {
    readonly replayId: string;
    readonly runs: number;
    readonly succeeded: number;
    readonly success: number | null;
    readonly pairedTasks: number;
    readonly discordantTasks: number;
    readonly discordance: number | null;
    readonly passRule: Record<string, unknown> | null;
  } | null;
  readonly measuringReplayId: string | null;
  readonly refuses: boolean;
  readonly minSuccess: number;
  readonly maxDiscordance: number;
}

const http = () => served(app);

const calibrationPath = () =>
  `/api/teams/${team.teamId.value}/stations/${BUILD}/calibration`;

interface SearchabilityRead {
  readonly searchable: boolean;
  readonly calibration: string | null;
  readonly reasons: readonly {
    readonly kind: string;
    readonly blocking: boolean;
    readonly severity: string;
    readonly reason: string;
    readonly todo: string;
  }[];
  readonly sentBackLack: {
    readonly tasks: number;
    readonly needed: number;
    readonly note: string;
  } | null;
}

const searchability = async (): Promise<SearchabilityRead> =>
  bodyOf<SearchabilityRead>(
    await bearing(readToken)
      .get(`/api/teams/${team.teamId.value}/stations/${BUILD}/searchability`)
      .expect(200),
  );

const kindsOf = (read: SearchabilityRead) =>
  read.reasons.map((each) => each.kind);

const bearing = (token: string) => ({
  get: (path: string) =>
    http().get(path).set('Authorization', `Bearer ${token}`),
  post: (path: string) =>
    http()
      .post(path)
      .set('Authorization', `Bearer ${token}`)
      .set('Spotlight-Client', 'cli/1.2.3')
      .send({}),
  delete: (path: string) =>
    http()
      .delete(path)
      .set('Authorization', `Bearer ${token}`)
      .set('Spotlight-Client', 'cli/1.2.3'),
});

const tokenWith = async (scopes: readonly string[]) => {
  const issued = await http()
    .post(`/api/v1/resources/workspaces/${team.workspaceId.value}/tokens`)
    .set(TEST_USER_HEADER, team.owner.value)
    .set('Idempotency-Key', randomUUID())
    .send({ name: `calibration-${scopes.join('-')}`, scopes });

  expect(issued.status).toBe(201);

  return issued.headers[TOKEN_HEADER];
};

const anOriginal = async (): Promise<string> => {
  const taskId = randomUUID();
  const runId = randomUUID();
  const archiveId = randomUUID();
  const at = new Date();

  await db.insert(schema.task).values({
    id: taskId,
    branch: `feat/test-${taskId}`,
    openedFrom: 'person',
    workspaceId: team.workspaceId.value,
    stationId: BUILD,
    title: `Drain queue ${runId.slice(0, 4)}`,
    description: 'It stalls on restart.',
    originStationId: BUILD,
    createdById: team.owner.value,
    assigneeId: team.owner.value,
    finishedAt: at,
    workingCopyReleasedAt: at,
  });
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
      stationId: BUILD,
      briefedTask: BriefedTask.of({
        stationId: StationId.of(BUILD),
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
  await acceptedByAPerson(
    app,
    {
      workspaceId: team.workspaceId,
      teamId: team.teamId,
      lineId: DELIVERY,
      stationId: BUILD,
      taskId,
      runId,
    },
    at,
  );

  return runId;
};

const endReplay = async (
  replayId: string,
  succeeded: (task: number, repeat: number) => boolean,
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
    const originals = [...new Set(entries.map((each) => each.original))].sort();

    for (const { position, original, repeat } of entries) {
      const scored = succeeded(originals.indexOf(original), repeat);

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
          checks: {
            state: scored ? 'passed' : 'failed',
            failedAt: scored ? [] : ['api'],
            why: null,
          },
          judging: {
            verdict: {
              reference: true,
              claimResults: [true, scored],
              claims: ['Does the task.', 'Says what it tested.'],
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
            : [{ code: 'check-failed', detail: 'api', steps: [], hunks: [] }],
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
};

const replayEnded = async (replayId: string) => {
  const subscriber = present(
    app.get(EventSubscribers).named('replays.record-replay-calibration'),
  );

  await subscriber.handle(
    new ReplayEnded(
      ReplayId.of(replayId),
      WorkspaceId.of(team.workspaceId.value),
      null,
      'finished',
    ),
    anOutboxRecord(),
  );
};

interface PlanRead {
  readonly tasks: number;
  readonly repeats: number;
  readonly runs: number;
  readonly expected: { readonly amount: number } | null;
  readonly judging: { readonly amount: number } | null;
  readonly ceiling: { readonly amount: number };
  readonly refusal: string | null;
}

const plan = async (): Promise<PlanRead> =>
  bodyOf<PlanRead>(
    await bearing(readToken).get(`${calibrationPath()}/plan`).expect(200),
  );

const read = async (): Promise<CalibrationRead> =>
  bodyOf<CalibrationRead>(
    await bearing(readToken).get(calibrationPath()).expect(200),
  );

const calibrationRows = () =>
  db
    .select()
    .from(schema.stationCalibration)
    .where(eq(schema.stationCalibration.stationId, BUILD));

beforeAll(async () => {
  app = await openApp(
    (module) =>
      module.overrideProvider(ATTACHMENT_STORE).useValue(attachmentStore),
    { env: { SPOTLIGHT_REPLAY_CALIBRATION: 'refuse' } },
  );
  db = app.get(DRIZZLE);

  // The workspace has no GitHub installation, so opening a pull request fails it at once: the opener runs only when a case drives it, not on the worker's next tick.
  const opener = app.get(OpenConfigPullRequests);

  openDuePullRequests = opener.processDue.bind(opener);
  opener.processDue = async () => {};

  team = await createTeam(
    db,
    app.get(DrizzleTaskRepository),
    `calibration-${randomUUID().slice(0, 8)}`,
  );

  await db.insert(schema.line).values({
    id: DELIVERY,
    workspaceId: team.workspaceId.value,
    teamId: team.teamId.value,
    key: 'delivery',
    name: 'Delivery',
    replayCheck: {
      maxRegressions: 0,
      ceiling: 4,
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
      id: randomUUID(),
      workspaceId: team.workspaceId.value,
      lineId: DELIVERY,
      key: 'completed',
      name: 'Completed',
      position: 2,
      kind: 'completed',
    },
  ]);

  readToken = await tokenWith(['read']);
  planToken = await tokenWith(['plan']);
}, 60_000);

afterAll(async () => {
  await app.close();
});

describe('a station’s replay calibration', () => {
  it('is not found while the station has no replay set', async () => {
    await bearing(readToken).get(calibrationPath()).expect(404);
  });

  it('leaves the station not searchable while no run reached it, and names only what its config lacks (DOP-1)', async () => {
    const read = await searchability();

    expect(read).toMatchObject({ searchable: false, calibration: null });
    expect(kindsOf(read)).toEqual(['no-judge']);
    expect(read.reasons[0]).toMatchObject({
      reason: 'The station has no judge.',
      todo: 'Searches compare replays only with the change people accepted. Please add a judge block with claims that a good run at this station makes true.',
      blocking: false,
      severity: 'info',
    });
  });

  it('names the recent runs left out of the replay set and why, instead of asking to accept work (R10-2)', async () => {
    const taskId = randomUUID();
    const runId = randomUUID();
    const at = new Date();

    await db.insert(schema.task).values({
      id: taskId,
      branch: `feat/test-${taskId}`,
      openedFrom: 'person',
      workspaceId: team.workspaceId.value,
      stationId: BUILD,
      title: 'Never started from a point',
      description: 'It stalls on restart.',
      originStationId: BUILD,
      createdById: team.owner.value,
      assigneeId: team.owner.value,
      finishedAt: at,
    });
    await insertRuns(db, {
      id: runId,
      workspaceId: team.workspaceId.value,
      ...requestedByTask(taskId, { teamId: team.teamId.value }),
      harness: 'claude-code',
      state: 'completed',
      exitCode: 0,
      endedAt: at,
      spec: {
        checkouts: [],
        command: { executable: 'claude-agent-acp', args: [] },
        briefing: 'Drain the queue.',
        handover: { options: ['ship', 'review'], noteLimit: 0 },
        resume: {},
      },
    });
    await db.insert(schema.dispatch).values(
      aDispatch({
        runId,
        workspaceId: team.workspaceId.value,
        taskId,
        stationId: BUILD,
        orderedAt: at,
        endedAt: at,
      }),
    );

    const read = await searchability();

    expect(
      read.reasons.find((each) => each.kind === 'no-runs-to-replay'),
    ).toMatchObject({
      reason: 'The station has no runs Spotlight can replay.',
      todo: '1 of 1 run: it never reported a starting point.',
      severity: 'warning',
    });
  });

  it('reads missing, under the default standard, once the station has a replay set', async () => {
    const originals: string[] = [];

    for (let at = 0; at < TASKS; at += 1) {
      originals.push(await anOriginal());
    }
    await keptSet(
      app,
      { workspaceId: team.workspaceId.value, stationId: BUILD },
      originals,
    );

    expect(await read()).toMatchObject({
      stationId: BUILD,
      status: 'missing',
      reading: null,
      measuringReplayId: null,
      refuses: true,
      minSuccess: 0.7,
      maxDiscordance: 0.2,
    });
  }, 120_000);

  it('plans every task twice under the replay_check ceiling before anyone starts one, unpriced until the live config is (R10-7)', async () => {
    expect(await plan()).toMatchObject({
      tasks: TASKS,
      repeats: 2,
      runs: 2 * TASKS,
      expected: null,
      judging: null,
      ceiling: { amount: 4 },
      refusal: null,
    });
  });

  it('waits for live runs of a config that replaced another, instead of pricing its replays from the other’s (DOP-43)', async () => {
    const earlier = Array.from({ length: 3 }, () => `run_${randomUUID()}`);
    const at = new Date();

    await db.insert(schema.runFact).values(
      earlier.map((runId) => ({
        runId,
        workspaceId: team.workspaceId.value,
        teamId: team.teamId.value,
        lineId: DELIVERY,
        stationId: BUILD,
        taskId: `task_${randomUUID()}`,
        fingerprint: 'e'.repeat(64),
        agentFingerprint: 'e'.repeat(64),
        harness: 'claude-code',
        repositories: [],
        skills: [],
        endedAt: at,
        beganAt: at,
        endedAs: 'completed' as const,
        ending: 'completed' as const,
        resolution: 'other' as const,
        ran: true,
        ranAConfig: false,
        runNumber: 1,
        asked: false,
        usageRecorded: true,
        harnessCost: 0.14,
        harnessCurrency: 'USD',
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
      })),
    );

    try {
      const refused = bodyOf<{ type: string; detail: string }>(
        await bearing(planToken).post(calibrationPath()).expect(409),
      );

      expect(refused.type).toBe('urn:spotlight:problem:awaiting-live-runs');
      expect((await plan()).refusal).toBe(refused.detail);
      expect(refused.detail).toBe(
        'The live config of the station changed, and no run of it has ended live yet. Runs of an earlier config do not tell what replaying this one costs, so Spotlight waits for 3 of its own before it calibrates the station. Please start the calibration again once they have ended.',
      );

      // A search would be refused for the same reason, so the station does not read as searchable (R10-34).
      const read = await searchability();

      expect(read.searchable).toBe(false);
      expect(read.reasons).toContainEqual({
        kind: 'awaiting-live-runs',
        reason: 'The live config is new and has too few live runs yet.',
        todo: 'The next search calibrates the station once 3 live runs end (0 so far).',
        blocking: true,
        severity: 'info',
        retryCeiling: null,
        draft: null,
        pendingJudgings: 0,
      });
    } finally {
      await db
        .delete(schema.runFact)
        .where(inArray(schema.runFact.runId, earlier));
    }
  });

  it('is stopped while it runs only by those who may plan, also while its runs start, and only once (R11-F5)', async () => {
    const replayId = present(
      bodyOf<CalibrationRead>(
        await bearing(planToken).post(calibrationPath()).expect(201),
      ).measuringReplayId,
    );
    const stopPath = (id: string) =>
      `/api/teams/${team.teamId.value}/stations/${BUILD}/calibrations/${id}/stop`;
    const runningPath = `/api/teams/${team.teamId.value}/lines/${DELIVERY}/stations/${BUILD}/running-replays`;

    await bearing(readToken).post(stopPath(replayId)).expect(403);
    await bearing(planToken).post(stopPath(randomUUID())).expect(404);
    // Another station's path does not stop it.
    await bearing(planToken)
      .post(
        `/api/teams/${team.teamId.value}/stations/${randomUUID()}/calibrations/${replayId}/stop`,
      )
      .expect(404);

    const stopped = await whileSaved(app, replayId, () =>
      bearing(planToken)
        .post(stopPath(replayId))
        .then((answer) => answer),
    );

    expect(stopped.status).toBe(204);

    const [replay] = await db
      .select({ state: schema.replay.state })
      .from(schema.replay)
      .where(eq(schema.replay.id, replayId));

    expect(replay.state).toBe('stopped');
    expect(
      bodyOf<{ readonly calibration: unknown }>(
        await bearing(readToken).get(runningPath).expect(200),
      ).calibration,
    ).toBeNull();
    await bearing(planToken).post(stopPath(replayId)).expect(409);

    // Out of the way of the calibration the next case starts: once the reading the stopped one left is recorded, it goes with the replay.
    await eventually(async () =>
      (await calibrationRows()).some((each) => each.replayId === replayId),
    );
    await db
      .delete(schema.replayEntry)
      .where(eq(schema.replayEntry.replayId, replayId));
    await db.delete(schema.replay).where(eq(schema.replay.id, replayId));
    await db
      .delete(schema.stationCalibration)
      .where(eq(schema.stationCalibration.replayId, replayId));
  });

  it('is started only by those who may plan, and starts one replay at a time', async () => {
    await bearing(readToken).post(calibrationPath()).expect(403);

    const started = bodyOf<CalibrationRead>(
      await bearing(planToken).post(calibrationPath()).expect(201),
    );
    const replayId = present(started.measuringReplayId);
    const [replay] = await db
      .select()
      .from(schema.replay)
      .where(eq(schema.replay.id, replayId));

    const entries = await db
      .select({ position: schema.replayEntry.position })
      .from(schema.replayEntry)
      .where(eq(schema.replayEntry.replayId, replayId));

    expect(entries).toHaveLength(2 * TASKS);
    expect(replay).toMatchObject({
      repeats: 2,
      liveCandidate: true,
      runSubset: null,
      searchId: null,
      ceilingAmount: 4,
    });
    expect(
      bodyOf<CalibrationRead>(
        await bearing(planToken).post(calibrationPath()).expect(200),
      ).measuringReplayId,
    ).toBe(replayId);
    expect((await plan()).refusal).toBe(
      'A calibration of the station is already running.',
    );
  });

  it('shows the station calibrating while the replay started above runs, with judging in what it spent (R10-10)', async () => {
    const replayId = present(
      bodyOf<CalibrationRead>(
        await bearing(planToken).post(calibrationPath()).expect(200),
      ).measuringReplayId,
    );
    await db.insert(schema.replayJudgeSpend).values({
      workspaceId: team.workspaceId.value,
      purpose: 'replay-judge',
      key: 'session_1',
      replayId,
      lineId: DELIVERY,
      stationId: BUILD,
      amount: 0.23,
      currency: 'USD',
      spentAt: new Date(),
    });

    const running = bodyOf<{
      readonly calibration: {
        readonly replayId: string;
        readonly spent: { readonly amount: number };
        readonly ceiling: { readonly amount: number };
      } | null;
    }>(
      await bearing(readToken)
        .get(
          `/api/teams/${team.teamId.value}/lines/${DELIVERY}/stations/${BUILD}/running-replays`,
        )
        .expect(200),
    );

    expect(running.calibration).toMatchObject({
      replayId,
      spent: { amount: 0.23 },
      ceiling: { amount: 4 },
    });
  });

  it('keeps the reading once the replay ends, and reads replay success on the accepted tasks against the standard', async () => {
    const { measuringReplayId } = await read();
    const replayId = present(measuringReplayId);

    // Four tasks fail in both repeats and three in the second only.
    await endReplay(
      replayId,
      (task, repeat) => task >= 7 || (task >= 4 && repeat === 1),
    );
    await replayEnded(replayId);

    const [row] = await calibrationRows();
    const calibration = await read();

    expect(row).toMatchObject({ replayId, version: 0 });
    expect(calibration.reading).toMatchObject({
      replayId,
      runs: 2 * TASKS,
      succeeded: 9,
      success: 0.45,
      pairedTasks: TASKS,
      discordantTasks: 3,
      discordance: 0.3,
      // Every replay met the comparison with the accepted run; its checks failed the others.
      referenceMisses: 0,
      passRule: {
        claims: 2,
        matchedRuns: 2 * TASKS,
        claimsMet: [2 * TASKS, 9],
        passThreshold: 0.5,
        succeededAtThreshold: 9,
        successAtThreshold: 0.45,
      },
    });
    expect(row.passRule).toMatchObject({ passThreshold: 0.5 });
    expect(calibration.status).toBe('off-live');
    expect(calibration.shortfalls).toEqual(['success', 'discordance']);
    expect(calibration.measuringReplayId).toBeNull();
    // What it cost stays shown once it ended, its judging included (F10).
    const running = bodyOf<{
      readonly calibration: unknown;
      readonly lastCalibration: {
        readonly replayId: string;
        readonly endedAt: string;
        readonly spent: { readonly amount: number };
        readonly ceiling: { readonly amount: number };
      } | null;
    }>(
      await bearing(readToken)
        .get(
          `/api/teams/${team.teamId.value}/lines/${DELIVERY}/stations/${BUILD}/running-replays`,
        )
        .expect(200),
    );

    expect(running.calibration).toBeNull();
    expect(running.lastCalibration).toMatchObject({
      replayId,
      ceiling: { amount: 4 },
    });
    expect(running.lastCalibration?.spent.amount).toBeGreaterThanOrEqual(0.23);
  });

  it('plans a calibration under the default replay_check, its ceiling sized from the plan, when the line leaves the block out (R11 F2, F1)', async () => {
    await db
      .update(schema.line)
      .set({ replayCheck: null })
      .where(eq(schema.line.id, DELIVERY));

    try {
      expect(await plan()).toMatchObject({
        runs: 2 * TASKS,
        ceiling: { amount: 8 },
        refusal: null,
      });
    } finally {
      await db
        .update(schema.line)
        .set({
          replayCheck: {
            maxRegressions: 0,
            ceiling: 4,
            currency: 'USD',
            minGain: 0.05,
          },
        })
        .where(eq(schema.line.id, DELIVERY));
    }
  });
});

describe('a calibration that could only read too few tasks twice (DOP-41)', () => {
  it('is refused when the replay_check ceiling cannot replay every task twice at what the live config last cost a run', async () => {
    const refused = bodyOf<{
      type: string;
      detail: string;
      raise: { ceiling: string; to: { amount: number } };
    }>(await bearing(planToken).post(calibrationPath()).expect(409));

    expect(refused.type).toBe('urn:spotlight:problem:ceiling-too-low');
    expect(refused.detail).toBe(
      'A calibration needs about 7.50 USD, over the 4.00 USD replay_check ceiling.',
    );
    expect(refused.raise).toEqual({
      ceiling: 'replay_check',
      to: { amount: 8, currency: 'USD' },
    });
    // The plan says the same before anyone starts it, with the need it is over the ceiling by (R10-7, R11 F11).
    expect(await plan()).toMatchObject({
      runs: 2 * TASKS,
      expected: { amount: 4 },
      judging: null,
      needed: { amount: 7.5 },
      refusal: refused.detail,
      raise: { to: { amount: 8 } },
    });
  });
});

describe('a calibration refused under a written replay_check ceiling (R11 F1)', () => {
  const raisesPath = () =>
    `/api/teams/${team.teamId.value}/stations/${BUILD}/ceiling-raises`;

  it('offers one action, Propose the priced amount, which opens a config pull request raising the ceiling and then stands in for it', async () => {
    expect(await plan()).toMatchObject({
      raise: {
        ceiling: 'replay_check',
        to: { amount: 8, currency: 'USD' },
        proposed: null,
      },
    });

    const refused = bodyOf<{ type: string }>(
      await bearing(planToken)
        .post(raisesPath())
        .send({ ceiling: 'replay_check' })
        .expect(409),
    );

    expect(refused.type).toBe('urn:spotlight:problem:no-source');

    await db
      .update(schema.line)
      .set({ source: { repository: 'acme/infra', path: 'teams/core.tf' } })
      .where(eq(schema.line.id, DELIVERY));

    try {
      await bearing(readToken)
        .post(raisesPath())
        .send({ ceiling: 'replay_check' })
        .expect(403);
      await bearing(planToken)
        .post(raisesPath())
        .send({ ceiling: 'budget' })
        .expect(422);

      const proposed = bodyOf<{ pullRequestId: string }>(
        await bearing(planToken)
          .post(raisesPath())
          .send({ ceiling: 'replay_check' })
          .expect(202),
      );
      const [row] = await db
        .select()
        .from(schema.configPullRequest)
        .where(eq(schema.configPullRequest.id, proposed.pullRequestId));

      expect(row).toMatchObject({
        state: 'opening',
        stationId: BUILD,
        candidateName: 'replay-check-ceiling',
        ceilingRaise: {
          ceiling: 'replay_check',
          onStation: false,
          from: 4,
          to: 8,
          currency: 'USD',
        },
      });
      expect(await plan()).toMatchObject({
        raise: { ceiling: 'replay_check', proposed: { url: null } },
      });
      // A second click finds the pull request the first one opened.
      expect(
        bodyOf<{ pullRequestId: string }>(
          await bearing(planToken)
            .post(raisesPath())
            .send({ ceiling: 'replay_check' })
            .expect(202),
        ).pullRequestId,
      ).toBe(proposed.pullRequestId);
      await bearing(planToken)
        .post(raisesPath())
        .send({ ceiling: 'search' })
        .expect(409);

      // Once it could not be opened, it no longer stands in for the raise.
      await openDuePullRequests();

      const [failed] = await db
        .select()
        .from(schema.configPullRequest)
        .where(eq(schema.configPullRequest.id, proposed.pullRequestId));

      expect(failed).toMatchObject({
        state: 'failed',
        errorCode: 'repository-unreachable',
      });
      expect(
        await eventually(async () => {
          const [notice] = await db
            .select()
            .from(schema.notice)
            .where(
              eq(
                schema.notice.subject,
                `station-search ${BUILD} ceiling raise failed ${proposed.pullRequestId}`,
              ),
            );

          return notice;
        }, 20_000),
      ).toMatchObject({
        headline:
          'Spotlight could not open the pull request to raise the replay check ceiling.',
        points: [
          expect.stringMatching(
            /^Reason: Workspace is not connected to GitHub\./,
          ),
          'Propose it again on the page of the station, or raise the ceiling in Terraform.',
        ],
      });
      expect(await plan()).toMatchObject({
        raise: {
          ceiling: 'replay_check',
          proposed: null,
          failed:
            'Spotlight could not open the pull request: workspace is not connected to GitHub.',
        },
      });
    } finally {
      await db
        .delete(schema.configPullRequest)
        .where(eq(schema.configPullRequest.stationId, BUILD));
      await db
        .update(schema.line)
        .set({ source: null })
        .where(eq(schema.line.id, DELIVERY));
    }
  });
});

describe('a station’s searchability once replays read off live (DOP-1)', () => {
  it('names the off-live calibration beside the missing judge, with or without a replay_check block', async () => {
    expect(kindsOf(await searchability())).toEqual([
      'no-judge',
      'replay-off-live',
    ]);

    await db
      .update(schema.line)
      .set({ replayCheck: null })
      .where(eq(schema.line.id, DELIVERY));

    const read = await searchability();

    expect(read).toMatchObject({ searchable: false, calibration: 'off-live' });
    expect(kindsOf(read)).toEqual(['no-judge', 'replay-off-live']);
    expect(read.reasons[1]?.todo).toMatch(
      /^The judge fails work people accepted \(11 of 20 replays of first runs they accepted as they were; Spotlight needs at least 70% to succeed\).*\. Two replays of a task disagree on 30% of tasks\. Maximum: 20%\. .*Then start a calibration again\.$/,
    );
  });
});

describe('a station whose accepted runs changed no file (R10)', () => {
  const askedOnHandover = async () => {
    const [set] = await db
      .select({ id: schema.replaySet.id })
      .from(schema.replaySet)
      .where(eq(schema.replaySet.stationId, BUILD));

    await db
      .update(schema.replaySetEntry)
      .set({ referenceQuestion: 'handover' })
      .where(eq(schema.replaySetEntry.setId, present(set).id));

    return present(set).id;
  };

  // The set's replays judged again, now on the handover question.
  const judgedOnHandover = async (setId: string) => {
    await db
      .update(schema.replayEntry)
      .set({
        judging: sql`jsonb_set(${schema.replayEntry.judging}, '{verdict,question}', '"handover"')`,
      })
      .where(
        sql`${schema.replayEntry.replayId} in (select id from replay where set_id = ${setId}) and ${schema.replayEntry.judging}->'verdict' is not null and ${schema.replayEntry.judging}->'verdict' <> 'null'::jsonb`,
      );
  };

  it('tracks live on its accepted side alone while the judge asks of its replays what the accepted change did', async () => {
    await db
      .update(schema.line)
      .set({
        replayCheck: {
          maxRegressions: 0,
          ceiling: 4,
          currency: 'USD',
          minGain: 0.05,
        },
      })
      .where(eq(schema.line.id, DELIVERY));
    await db
      .update(schema.stationCalibration)
      .set({
        succeeded: 18,
        discordantTasks: 1,
        missedClaims: [],
        passRule: null,
      })
      .where(eq(schema.stationCalibration.stationId, BUILD));

    expect((await read()).status).toBe('tracks-live');
    expect((await searchability()).sentBackLack).toBeNull();
  });

  it('reads again a reading whose replays answered the question asked before, once the judge asks only where its replays hand the task', async () => {
    await askedOnHandover();

    expect((await read()).status).toBe('stale');
  });

  it('stays too few, and asks for runs people sent back, on a reading judged on the handover question', async () => {
    await judgedOnHandover(await askedOnHandover());

    expect((await read()).status).toBe('too-few');

    const searched = await searchability();

    expect(searched).toMatchObject({
      searchable: false,
      calibration: 'too-few',
    });
    expect(
      searched.reasons.find((each) => each.kind === 'replay-uncalibrated'),
    ).toMatchObject({
      reason: 'Calibrating this station needs runs people sent back.',
      todo: 'Sent back: 0 of 5 needed. Please send back first runs the station gets wrong.',
      blocking: true,
    });
    expect(searched.sentBackLack).toEqual({
      tasks: 0,
      needed: 5,
      note: 'Calibration needs 5 runs people sent back; this station has 0.',
    });
  });

  it('refreshes the set before it starts a calibration, and refuses one that could not read the side its claims are proved on', async () => {
    const [set] = await db
      .select({ id: schema.replaySet.id })
      .from(schema.replaySet)
      .where(eq(schema.replaySet.stationId, BUILD));
    const entries = await db
      .select({
        runId: schema.replaySetEntry.runId,
        taskId: schema.replaySetEntry.taskId,
      })
      .from(schema.replaySetEntry)
      .where(eq(schema.replaySetEntry.setId, present(set).id));
    const replays = async () =>
      (
        await db
          .select({ id: schema.replay.id })
          .from(schema.replay)
          .where(eq(schema.replay.setId, present(set).id))
      ).length;
    const before = await replays();

    // Its accepted runs changed no file and handed the task on with a note; the set, kept before the refresh learned that, asks no question yet.
    await db.delete(schema.runJournalEntry).where(
      and(
        inArray(
          schema.runJournalEntry.runId,
          entries.map((each) => each.runId),
        ),
        eq(schema.runJournalEntry.type, 'tool.changed'),
      ),
    );
    await db.insert(schema.taskNote).values(
      entries.map((each) => ({
        taskId: each.taskId,
        position: 0,
        stationId: BUILD,
        body: 'Clear to plan: yes.',
        at: new Date(),
        voice: 'station' as const,
        runId: each.runId,
        kind: 'passed' as const,
      })),
    );
    await db
      .update(schema.replaySetEntry)
      .set({ referenceQuestion: null })
      .where(eq(schema.replaySetEntry.setId, present(set).id));

    const refused = bodyOf<{ type: string; title: string; detail: string }>(
      await bearing(planToken).post(calibrationPath()).expect(409),
    );

    expect(refused.type).toBe('urn:spotlight:problem:too-few-sent-back');
    expect(refused.title).toBe(
      'Replay set has too few runs people sent back to calibrate',
    );
    expect(refused.detail).toBe(
      'Calibrating this station needs runs people sent back. Sent back: 0 of 5 needed. Please send back first runs the station gets wrong.',
    );
    expect(
      (
        await db
          .select({ question: schema.replaySetEntry.referenceQuestion })
          .from(schema.replaySetEntry)
          .where(eq(schema.replaySetEntry.setId, present(set).id))
      ).map((each) => each.question),
    ).toEqual(entries.map(() => 'handover'));
    expect(await replays()).toBe(before);
  });
});

interface ReplaySetRead {
  readonly entries: readonly { readonly runId: string }[];
  readonly dropped: readonly { readonly runId: string }[];
}

describe('a run a person drops from the replay set (R11 F6)', () => {
  const setPath = () =>
    `/api/teams/${team.teamId.value}/stations/${BUILD}/replay-set`;
  const runsIn = (set: ReplaySetRead) => set.entries.map((each) => each.runId);

  it('leaves the set for good, and the set takes in the next eligible run in its place', async () => {
    const before = bodyOf<ReplaySetRead>(
      await bearing(readToken).get(setPath()).expect(200),
    );
    const stale = present(before.entries[0]).runId;
    const next = await anOriginal();

    await bearing(readToken)
      .delete(`${setPath()}/entries/${stale}`)
      .expect(403);

    const after = bodyOf<ReplaySetRead>(
      await bearing(planToken)
        .delete(`${setPath()}/entries/${stale}`)
        .expect(200),
    );

    expect(runsIn(after)).not.toContain(stale);
    expect(runsIn(after)).toContain(next);
    expect(after.dropped.map((each) => each.runId)).toEqual([stale]);

    await bearing(planToken)
      .delete(`${setPath()}/entries/${stale}`)
      .expect(404);
    expect(
      runsIn(
        bodyOf<ReplaySetRead>(
          await bearing(readToken).get(setPath()).expect(200),
        ),
      ),
    ).not.toContain(stale);
  }, 120_000);
});
