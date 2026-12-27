import { randomUUID } from 'node:crypto';

import type { INestApplication } from '@nestjs/common';
import type { DrizzleDatabase } from '@platform/persistence/drizzle/drizzle.client';
import { DRIZZLE } from '@platform/persistence/drizzle/drizzle.constants';
import {
  PULL_REQUEST_HEADS,
  type PullRequestHeadsPort,
} from '@replays/application/ports/pull-request-heads.port';
import { CheckEvaluations } from '@replays/application/services/check-evaluations.service';
import { DispatchReplayRuns } from '@replays/application/services/dispatch-replay-runs.service';
import { EnsureCheckBaselines } from '@replays/application/services/ensure-check-baselines.service';
import { LiveCandidates } from '@replays/application/services/live-candidates.service';
import { RefreshReplaySets } from '@replays/application/services/refresh-replay-sets.service';
import { StartCheckReplays } from '@replays/application/services/start-check-replays.service';
import { StartWantedBaseline } from '@replays/application/services/start-wanted-baseline.service';
import { StopSupersededChecks } from '@replays/application/services/stop-superseded-checks.service';
import { ReplayCheck } from '@replays/domain/aggregates/replay-check.aggregate';
import type { ReplayBaselineRequested } from '@replays/domain/events/replay-baseline-requested.event';
import { ReplayCheckReplacedError } from '@replays/domain/exceptions/replay-check-replaced.error';
import type { ReplaySetRepository } from '@replays/domain/repositories/replay-set.repository';
import { AskedPush } from '@replays/domain/value-objects/asked-push.vo';
import { CandidateId } from '@replays/domain/value-objects/candidate-id.vo';
import { PlannedRef } from '@replays/domain/value-objects/planned-ref.vo';
import { ReplayCheckId } from '@replays/domain/value-objects/replay-check-id.vo';
import { ReplayId } from '@replays/domain/value-objects/replay-id.vo';
import { ReplaySetId } from '@replays/domain/value-objects/replay-set-id.vo';
import { ReplayThreshold } from '@replays/domain/value-objects/replay-threshold.vo';
import { ReusedReplays } from '@replays/domain/value-objects/reused-replays.vo';
import { SetEntriesDigest } from '@replays/domain/value-objects/set-entries-digest.vo';
import { StationFingerprint } from '@replays/domain/value-objects/station-fingerprint.vo';
import { StationHashes } from '@replays/domain/value-objects/station-hashes.vo';
import { DrizzleReplayCheckRepository } from '@replays/infrastructure/persistence/drizzle/repositories/replay-check.repository';
import { DrizzleReplaySetRepository } from '@replays/infrastructure/persistence/drizzle/repositories/replay-set.repository';
import { DrizzleReplayRepository } from '@replays/infrastructure/persistence/drizzle/repositories/replay.repository';
import {
  WORKING_COPY_ARCHIVE_STORE,
  type WorkingCopyArchiveStorePort,
} from '@runs/application/ports/working-copy-archive-store.port';
import {
  CLOCK,
  type ClockPort,
} from '@shared-kernel/application/ports/clock.port';
import {
  TRANSACTION,
  type TransactionPort,
} from '@shared-kernel/application/ports/transaction.port';
import { firstOf } from '@shared-kernel/domain/item-at';
import { nonEmpty } from '@shared-kernel/domain/non-empty';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { present } from '@shared-kernel/domain/present.fake-spec';
import { ChangeActor } from '@shared-kernel/domain/value-objects/change-actor.vo';
import { Repository } from '@shared-kernel/domain/value-objects/repository.vo';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import {
  ATTACHMENT_STORE,
  type AttachmentStorePort,
} from '@work/application/ports/attachment-store.port';
import { BriefedTask } from '@work/domain/value-objects/briefed-task.vo';
import { DrizzleTaskRepository } from '@work/infrastructure/persistence/drizzle/repositories/task.repository';
import { eq, inArray, sql } from 'drizzle-orm';
import {
  afterAll,
  beforeAll,
  describe,
  expect,
  it,
  onTestFinished,
  vi,
} from 'vitest';

import { acceptedByAPerson, journaledChange } from './support/accepted-runs';
import {
  type Answer,
  openApp,
  type Problem,
  served,
  TEST_USER_HEADER,
} from './support/app';
import { bodyOf } from './support/body';
import { insertRuns } from './support/ended-runs';
import { eventually } from './support/eventually';
import {
  duringASave,
  whileACheckIsWritten,
  whileSaved,
} from './support/held-saves';
import { keptSet } from './support/kept-sets';
import { deleteRunnersOf } from './support/runners';
import { aDispatch, requestedByTask } from './support/runs';
import * as schema from './support/schema';
import { insertStations } from './support/stations';
import { createTeam } from './support/team';

const HOST = `host-check-${randomUUID().slice(0, 8)}`;
const IMAGE = 'ghcr.io/acme/runner:main';
const POOL_TOKEN = `${'c'.repeat(8)}${randomUUID().replaceAll('-', '')}`;
const DELIVERY = randomUUID();
const BUILD = randomUUID();
const SHIP = randomUUID();
const COMMIT = '4f7c2a9e1b3d5f8a0c6e2b4d7f9a1c3e5b8d0f2a';
const TOKEN_HEADER = 'spotlight-workspace-token';
// R7-5: the check spends 16 in all, 4 on the change's 1 repeat and 12 on its baseline's 3.
const LIVE_CHECK = {
  maxRegressions: 0,
  ceiling: 16,
  currency: 'USD',
  minGain: 0.05,
};

const attachmentStore = partial<AttachmentStorePort>({
  received: async () => [],
  stored: async () => true,
  taken: async () => undefined,
  open: async () => ({ bytes: new Uint8Array([1]), contentType: 'image/png' }),
});

const archiveStore: WorkingCopyArchiveStorePort = {
  grantUpload: async (archive) => ({
    url: `https://archives.test/${archive.id.value}`,
    headers: {},
  }),
  stored: async (archive) =>
    archive.location.kind === 'spotlight' ? archive.location : null,
  grantDownload: async (archive) =>
    `https://archives.test/${archive.id.value}?download`,
  remove: async () => {},
};

let app: INestApplication;
let db: DrizzleDatabase;
let team: Awaited<ReturnType<typeof createTeam>>;
let readToken: string;
let planToken: string;
let stranger: string;
let keptSetId: string;
let originals: string[];

interface CheckAnswer {
  readonly id: string;
  readonly reused: boolean;
}

const http = () => served(app);

const owner = () => ({
  get: (path: string) =>
    http().get(path).set(TEST_USER_HEADER, team.owner.value),
  post: (path: string, body?: object) =>
    http()
      .post(path)
      .set(TEST_USER_HEADER, team.owner.value)
      .send(body ?? {}),
  patch: (path: string) =>
    http().patch(path).set(TEST_USER_HEADER, team.owner.value),
  delete: (path: string) =>
    http().delete(path).set(TEST_USER_HEADER, team.owner.value),
});

const bearing = (token: string) => ({
  get: (path: string) =>
    http().get(path).set('Authorization', `Bearer ${token}`),
  post: (path: string, body: object, key: string | null = randomUUID()) => {
    const request = http()
      .post(path)
      .set('Authorization', `Bearer ${token}`)
      .set('Spotlight-Client', 'cli/1.2.3');

    return (nonEmpty(key) ? request.set('Idempotency-Key', key) : request).send(
      body,
    );
  },
  delete: (path: string) =>
    http().delete(path).set('Authorization', `Bearer ${token}`),
});

const teamPath = () => `/api/teams/${team.teamId.value}`;

const planned = (more: Record<string, unknown> = {}) => ({
  key: 'build',
  name: 'Build',
  kind: 'work',
  harness: 'claude-code',
  prompt: 'Build it, with care.',
  check: 'true',
  diffs: false,
  judge: {
    claims: ['It builds.'],
  },
  passesTo: ['ship'],
  ...more,
});

const checkBody = (station: unknown, pullRequest = 42) => ({
  lineId: DELIVERY,
  stationKey: 'build',
  station,
  reference: { commit: COMMIT, pullRequest },
});

interface CheckRead {
  id: string;
  result: string;
  undecidedBecause: string | null;
  replayId: string;
  baselineReplayId: string | null;
  attempt: number;
  candidateId: string;
  scoringPinnedToLive: string[];
  reused?: boolean;
  threshold: {
    maxRegressions: number;
    ceiling: { amount: number; currency: string };
    unpricedRun?: { amount: number; currency: string } | null;
  };
  taskCount: number;
  compared: number;
  tasks: {
    taskId: string;
    originalRunId: string;
    title: string | null;
    regressed: boolean;
    live: { result: string; successRate: number | null; reason: string };
    candidate: { result: string; successRate: number | null; reason: string };
  }[];
}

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

const createSet = (runs: readonly string[]) =>
  keptSet(app, { workspaceId: team.workspaceId.value, stationId: BUILD }, runs);

const readCheck = async (id: string, token = readToken): Promise<CheckRead> =>
  bodyOf<CheckRead>(
    await bearing(token).get(`${teamPath()}/replay-checks/${id}`).expect(200),
  );

const replayStarted = (replayId: string) =>
  eventually(
    async () =>
      (
        await db
          .select({ id: schema.replay.id })
          .from(schema.replay)
          .where(eq(schema.replay.id, replayId))
      ).length > 0,
    60_000,
  );

const startCheck = async (
  station: unknown,
  pullRequest = 42,
): Promise<CheckRead> => {
  const started = bodyOf<CheckRead>(
    await bearing(planToken)
      .post(`${teamPath()}/replay-checks`, checkBody(station, pullRequest))
      .expect(201),
  );

  await replayStarted(started.replayId);

  return started;
};

const baselineOf = (check: CheckRead) =>
  eventually(async () => (await readCheck(check.id)).baselineReplayId);

const endReplay = async (
  replayId: string,
  succeeded: (position: number) => boolean | null,
  state: 'finished' | 'stopped' = 'finished',
) => {
  const now = new Date();

  await db.transaction(async (tx) => {
    await tx
      .select({ id: schema.replay.id })
      .from(schema.replay)
      .where(eq(schema.replay.id, replayId))
      .for('update');
    const entries = await tx
      .select()
      .from(schema.replayEntry)
      .where(eq(schema.replayEntry.replayId, replayId));

    for (const entry of entries) {
      const scored = succeeded(entry.position);

      await tx
        .update(schema.replayEntry)
        .set({
          runId: randomUUID(),
          queued: true,
          unreplayableReason: null,
          notRun: false,
          waiting: false,
          occupying: false,
          unconfirmed: false,
          result: 'completed',
          stopped: false,
          asked: false,
          next: 'ship',
          endedAt: now,
          measured: true,
          steps: 10,
          ms: 60_000,
          changedLines: 4,
          harnessCostAmount: 0.25,
          harnessCostCurrency: 'USD',
          checks: {
            state: scored === false ? 'failed' : 'passed',
            failedAt: scored === false ? ['api'] : [],
            why: null,
          },
          judging:
            scored === null
              ? { verdict: null, unjudged: 'no-reference' }
              : {
                  verdict: {
                    reference: true,
                    claimResults: [],
                    claims: [],
                    passThreshold: 1,
                    model: 'stub/judge',
                    reasons: [],
                    guidance: null,
                  },
                  unjudged: null,
                },
          succeeded: scored,
          reasons:
            scored === false
              ? [{ code: 'check-failed', detail: 'api', steps: [], hunks: [] }]
              : [],
        })
        .where(
          sql`${schema.replayEntry.replayId} = ${replayId} and ${schema.replayEntry.position} = ${entry.position}`,
        );
    }

    await tx
      .update(schema.replay)
      .set({
        state,
        endedAt: now,
        stoppedAt: state === 'stopped' ? now : null,
        stoppedBecause: state === 'stopped' ? 'superseded' : null,
        version: sql`${schema.replay.version} + 1`,
      })
      .where(eq(schema.replay.id, replayId));
  });
};

const tokenWith = async (scopes: readonly string[]) => {
  const issued = await http()
    .post(`/api/v1/resources/workspaces/${team.workspaceId.value}/tokens`)
    .set(TEST_USER_HEADER, team.owner.value)
    .set('Idempotency-Key', randomUUID())
    .send({ name: `checks-${scopes.join('-')}`, scopes });

  expect(issued.status).toBe(201);

  return issued.headers[TOKEN_HEADER];
};

beforeAll(async () => {
  app = await openApp((module) =>
    module
      .overrideProvider(WORKING_COPY_ARCHIVE_STORE)
      .useValue(archiveStore)
      .overrideProvider(ATTACHMENT_STORE)
      .useValue(attachmentStore),
  );
  // No replay here gets runs: its workspace has no GitHub, so they would fail at once and finish the replay before a test stops or ends it.
  app.get(DispatchReplayRuns).processDue = async () => {};
  db = app.get(DRIZZLE);
  team = await createTeam(
    db,
    app.get(DrizzleTaskRepository),
    `checks-${randomUUID().slice(0, 8)}`,
  );

  await db.insert(schema.line).values({
    id: DELIVERY,
    workspaceId: team.workspaceId.value,
    teamId: team.teamId.value,
    key: 'delivery',
    name: 'Delivery',
    replayCheck: LIVE_CHECK,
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
      id: SHIP,
      workspaceId: team.workspaceId.value,
      lineId: DELIVERY,
      key: 'ship',
      name: 'Ship',
      position: 2,
      kind: 'work',
      harness: 'claude-code',
    },
    {
      id: randomUUID(),
      workspaceId: team.workspaceId.value,
      lineId: DELIVERY,
      key: 'completed',
      name: 'Completed',
      position: 3,
      kind: 'completed',
    },
  ]);
  await db.insert(schema.stationRoute).values({
    stationId: BUILD,
    toStationId: SHIP,
  });

  stranger = randomUUID();
  await db.insert(schema.user).values({
    id: stranger,
    name: 'Eve',
    email: `${stranger}@example.com`,
  });

  await http()
    .post(`/api/v1/resources/workspaces/${team.workspaceId.value}/runner-pools`)
    .set(TEST_USER_HEADER, team.owner.value)
    .set('Idempotency-Key', randomUUID())
    .send({ key: 'hosts', labels: ['linux'], token: POOL_TOKEN })
    .expect(201);
  await http()
    .put(`/api/hosts/${HOST}`)
    .set('Authorization', `Bearer ${POOL_TOKEN}`)
    .send({
      bootId: 'boot_1',
      name: 'build-box',
      release: '0.1.0',
      containerRuntime: 'docker',
      capacity: 8,
      running: [],
      images: [
        {
          image: IMAGE,
          isDefault: true,
          harnesses: [{ id: 'claude-code', models: [] }],
        },
      ],
    })
    .expect(200);

  readToken = await tokenWith(['read']);
  planToken = await tokenWith(['plan']);
  originals = [await anOriginal(), await anOriginal(), await anOriginal()];
}, 60_000);

afterAll(async () => {
  await deleteRunnersOf(db, team.workspaceId.value);
  await app.close();
});

// The workspace has no GitHub connection, so each run ends as failed the moment it is queued, and a replay whose runs all ended is finished before a stop comes. Held back, a replay stays queued until the test stops it.
const startingNoRuns = () => {
  const turn = vi
    .spyOn(app.get(DispatchReplayRuns), 'processDue')
    .mockResolvedValue();

  onTestFinished(() => turn.mockRestore());
};

// A test that ran out of time would go on inside the next one, at the same station, and its check would keep the next one's baseline running.
describe('a replay check', { timeout: 180_000 }, () => {
  it('answers no-runs-to-replay, saying why, when the station has no replay set yet', async () => {
    const rejected = (await bearing(planToken)
      .post(`${teamPath()}/replay-checks`, checkBody(planned()))
      .expect(409)) as Answer<Problem>;

    expect(rejected.headers['content-type']).toContain(
      'application/problem+json',
    );
    expect(rejected.body.type).toBe('urn:spotlight:problem:no-runs-to-replay');
    expect(rejected.body.detail).toContain(
      'Station build has no replay set yet.',
    );
  });

  it('answers no-runs-to-replay, saying why, when the station’s replay set has no runs yet', async () => {
    await createSet([]);

    const rejected = (await bearing(planToken)
      .post(`${teamPath()}/replay-checks`, checkBody(planned()))
      .expect(409)) as Answer<Problem>;

    expect(rejected.body.type).toBe('urn:spotlight:problem:no-runs-to-replay');
    expect(rejected.body.detail).toBe(
      'Station build has no runs in its replay set yet.',
    );
  });

  it('names each problem of a planned station the line would not take, and rejects one that changes nothing that runs', async () => {
    keptSetId = await createSet(originals);
    const invalid = (await bearing(planToken)
      .post(
        `${teamPath()}/replay-checks`,
        checkBody(planned({ effort: 'huge' })),
      )
      .expect(422)) as Answer<Problem>;

    expect(invalid.body.errors).toEqual([
      expect.objectContaining({ path: 'station.effort', severity: 'error' }),
    ]);

    const unchanged = (await bearing(planToken)
      .post(
        `${teamPath()}/replay-checks`,
        checkBody({
          key: 'build',
          name: 'Build',
          kind: 'work',
          harness: 'claude-code',
          prompt: 'Build it.',
          check: 'make test',
          diffs: false,
          decisions: false,
          memories: false,
          passesTo: ['ship'],
        }),
      )
      .expect(409)) as Answer<Problem>;

    expect(unchanged.body.type).toBe('urn:spotlight:problem:nothing-to-replay');
    expect(unchanged.body.detail).toContain('check');
  });

  it('is started only by those who may plan, with an Idempotency-Key, and read by any reader of the team', async () => {
    await bearing(readToken)
      .post(`${teamPath()}/replay-checks`, checkBody(planned()))
      .expect(403);
    await bearing(planToken)
      .post(`${teamPath()}/replay-checks`, checkBody(planned()), null)
      .expect(400);
    await http()
      .post(`${teamPath()}/replay-checks`)
      .set(TEST_USER_HEADER, stranger)
      .set('Idempotency-Key', randomUUID())
      .send(checkBody(planned()))
      .expect(404);
  });

  it('replays the planned change scored with the live check and judge, under the live line’s threshold, against a baseline', async () => {
    const check = await startCheck(planned());

    expect(check).toMatchObject({
      result: 'running',
      scoringPinnedToLive: ['check', 'judge', 'diffs'],
      threshold: {
        maxRegressions: 0,
        ceiling: { amount: 16, currency: 'USD' },
      },
      taskCount: 3,
    });
    expect(check).not.toHaveProperty('replayUrl');
    expect(check.tasks).toHaveLength(3);
    expect(
      bodyOf<{ checks: unknown[] }>(
        await bearing(readToken)
          .get(
            `${teamPath()}/lines/${DELIVERY}/stations/${BUILD}/running-replays`,
          )
          .expect(200),
      ).checks,
    ).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          checkId: check.id,
          pullRequest: 42,
          // R7-5: what it replays, and the most it may spend with its own baseline.
          plan: {
            tasks: 3,
            patternTasks: 0,
            repeats: 1,
            baselineRepeats: 3,
            ceiling: { amount: 16, currency: 'USD' },
          },
        }),
      ]),
    );

    const candidate = firstOf(
      await db
        .select()
        .from(schema.replayCandidate)
        .where(eq(schema.replayCandidate.id, check.candidateId)),
    );
    expect(candidate?.kind).toBe('planned');
    expect(candidate?.name).toBe('Planned change, PR #42');
    expect(candidate?.referenceCommit).toBe(COMMIT);
    expect(candidate?.station).toMatchObject({
      check: 'npm test',
      diffs: true,
    });
    expect(candidate?.station).not.toHaveProperty('judge');

    const [replay] = await db
      .select()
      .from(schema.replay)
      .where(eq(schema.replay.id, check.replayId));
    expect(replay).toMatchObject({
      checked: true,
      ceilingAmount: 4,
      ceilingCurrency: 'USD',
    });
    const baseline = firstOf(
      await db
        .select()
        .from(schema.replay)
        .where(eq(schema.replay.id, await baselineOf(check))),
    );
    expect(baseline?.baseline).toBe(true);

    await db
      .update(schema.line)
      .set({
        replayCheck: {
          maxRegressions: 9,
          ceiling: 900,
          currency: 'USD',
          minGain: 0.05,
        },
      })
      .where(eq(schema.line.id, DELIVERY));
    try {
      expect((await readCheck(check.id)).threshold).toMatchObject({
        maxRegressions: 0,
        ceiling: { amount: 16, currency: 'USD' },
      });
    } finally {
      await db
        .update(schema.line)
        .set({ replayCheck: LIVE_CHECK })
        .where(eq(schema.line.id, DELIVERY));
    }

    const again = await bearing(planToken)
      .post(`${teamPath()}/replay-checks`, checkBody(planned()))
      .expect(200);
    expect(again.body).toMatchObject({ id: check.id, reused: true });
    expect(again.headers['idempotent-replayed']).toBeUndefined();
    const elsewhere = (await bearing(planToken)
      .post(`${teamPath()}/replay-checks`, checkBody(planned(), 43))
      .expect(201)) as Answer<{
      readonly id: string;
      readonly reused: boolean;
    }>;
    expect(elsewhere.body).toMatchObject({ reused: false });
    expect(elsewhere.body.id).not.toBe(check.id);
    expect(check.reused).toBe(false);
    expect(check.threshold.unpricedRun?.currency).toBe('USD');
    expect(check.threshold.unpricedRun?.amount).toBeCloseTo(4 / 3, 5);

    const key = randomUUID();
    const once = (await bearing(planToken)
      .post(
        `${teamPath()}/replay-checks`,
        checkBody(planned({ prompt: 'Build it, once.' })),
        key,
      )
      .expect(201)) as Answer<CheckAnswer>;
    const retried = (await bearing(planToken)
      .post(
        `${teamPath()}/replay-checks`,
        checkBody(planned({ prompt: 'Build it, once.' })),
        key,
      )
      .expect(201)) as Answer<CheckAnswer>;
    expect(retried.body.id).toBe(once.body.id);
    expect(retried.body.reused).toBe(false);
    expect(retried.headers['idempotent-replayed']).toBe('true');
  });

  it('passes when no task regressed past the threshold, and fails, naming why, when one did', async () => {
    const passing = await startCheck(
      planned({ prompt: 'Build it, and pass.' }),
    );
    await endReplay(await baselineOf(passing), () => true);
    await endReplay(passing.replayId, () => true);

    const passed = await readCheck(passing.id);

    expect(passed).toMatchObject({
      result: 'passed',
      undecidedBecause: null,
      compared: 3,
    });
    expect(passed.tasks.map((each) => each.regressed)).toEqual([
      false,
      false,
      false,
    ]);
    for (const each of passed.tasks) {
      expect(each.live.result).toBe('succeeded');
      expect(each.candidate.result).toBe('succeeded');
      expect(each.live.reason).toMatch(/^[A-Z].*\.$/);
      expect(each.candidate.reason).toMatch(/^[A-Z].*\.$/);
    }

    const failing = await startCheck(
      planned({ prompt: 'Build it, and fail.' }),
    );
    await endReplay(failing.replayId, (position) => position !== 1);

    const failed = await readCheck(failing.id);
    expect(failed.result).toBe('failed');
    expect(failed.tasks[0]).toMatchObject({
      regressed: true,
      live: { result: 'succeeded', successRate: 1 },
      candidate: {
        result: 'failed',
        successRate: 0,
        reason: 'Checks failed: api.',
      },
    });
    expect(failed.tasks.filter((each) => each.regressed)).toHaveLength(1);
  });

  it('offers to raise a written ceiling too low for the paired tasks, in one sentence (R11 F11)', async () => {
    await db
      .update(schema.line)
      .set({ replayCheck: { ...LIVE_CHECK, ceiling: 1 } })
      .where(eq(schema.line.id, DELIVERY));

    try {
      const refused = (await bearing(planToken)
        .post(
          `${teamPath()}/replay-checks`,
          checkBody(planned({ prompt: 'Build it, over the ceiling.' })),
        )
        .expect(409)) as Answer<
        Problem & { raise: { ceiling: string; to: { amount: number } } }
      >;

      expect(refused.body.type).toBe(
        'urn:spotlight:problem:check-ceiling-too-low',
      );
      expect(refused.body.detail).toMatch(
        /^A check needs about \d+\.\d{2} USD, over the 1\.00 USD replay_check ceiling\.$/,
      );
      expect(refused.body.raise.ceiling).toBe('replay_check');
      expect(refused.body.raise.to.amount).toBeGreaterThan(1);
    } finally {
      await db
        .update(schema.line)
        .set({ replayCheck: LIVE_CHECK })
        .where(eq(schema.line.id, DELIVERY));
    }
  });

  it('fails no change on a regression the station’s replay noise allows when the line writes no limit (R11-F16)', async () => {
    await db
      .update(schema.line)
      .set({ replayCheck: { ...LIVE_CHECK, maxRegressions: null } })
      .where(eq(schema.line.id, DELIVERY));

    try {
      const noisy = await startCheck(
        planned({ prompt: 'Build it, and fail once by chance.' }),
      );
      await endReplay(noisy.replayId, (position) => position !== 1);

      const read = await readCheck(noisy.id);

      expect(read.tasks.filter((each) => each.regressed)).toHaveLength(1);
      expect(read.threshold.maxRegressions).toBeGreaterThanOrEqual(1);
      expect(read.result).not.toBe('failed');
    } finally {
      await db
        .update(schema.line)
        .set({ replayCheck: LIVE_CHECK })
        .where(eq(schema.line.id, DELIVERY));
    }
  });

  it('is undecided when its replay stopped, or too few tasks were scored', async () => {
    const stopping = await startCheck(
      planned({ prompt: 'Build it, then stop.' }),
    );
    await endReplay(stopping.replayId, () => true, 'stopped');

    expect(await readCheck(stopping.id)).toMatchObject({
      result: 'undecided',
      undecidedBecause: 'stopped',
    });

    const unscored = await startCheck(
      planned({ prompt: 'Build it, unscored.' }),
    );
    await endReplay(unscored.replayId, (position) =>
      position === 0 ? true : null,
    );

    expect(await readCheck(unscored.id)).toMatchObject({
      result: 'undecided',
      undecidedBecause: 'too-few-scored',
      compared: 1,
    });
  });

  it('starts another attempt once the earlier one is undecided, the threshold changed or the set changed, and returns the attempt that still applies', async () => {
    const change = planned({ prompt: 'Build it, attempted.' });
    const first = await startCheck(change);
    expect(first.attempt).toBe(1);

    await endReplay(first.replayId, () => true, 'stopped');
    const second = await startCheck(change);
    expect(second.attempt).toBe(2);

    await db
      .update(schema.line)
      .set({ replayCheck: { ...LIVE_CHECK, maxRegressions: 1 } })
      .where(eq(schema.line.id, DELIVERY));
    try {
      expect((await startCheck(change)).attempt).toBe(3);
    } finally {
      await db
        .update(schema.line)
        .set({ replayCheck: LIVE_CHECK })
        .where(eq(schema.line.id, DELIVERY));
    }

    const current = (await bearing(planToken)
      .post(`${teamPath()}/replay-checks`, checkBody(change))
      .expect(200)) as Answer<CheckAnswer>;
    expect(current.body.id).toBe(second.id);

    expect(
      await app.get(RefreshReplaySets).refreshBefore(ReplaySetId.of(keptSetId)),
    ).toBe(false);

    await createSet(originals.filter((each) => each !== originals[1]));
    expect((await startCheck(change)).attempt).toBe(4);
  });

  it('checks a change to the line’s repositories or to where a task may go next, and never moves where the station runs', async () => {
    const live = {
      key: 'build',
      name: 'Build',
      kind: 'work',
      harness: 'claude-code',
      prompt: 'Build it.',
      check: 'npm test',
      passesTo: ['ship'],
    };
    const imaged = bodyOf<CheckRead>(
      await bearing(planToken)
        .post(`${teamPath()}/replay-checks`, {
          ...checkBody({ ...live, runners: ['gpu'] }),
          line: {
            repositories: [
              {
                name: 'acme/api',
                setup: 'npm ci',
                image: 'ghcr.io/acme/api:next',
              },
            ],
          },
        })
        .expect(201),
    );

    expect(imaged.scoringPinnedToLive).toEqual(['runners']);
    const candidate = firstOf(
      await db
        .select()
        .from(schema.replayCandidate)
        .where(eq(schema.replayCandidate.id, imaged.candidateId)),
    );
    expect(candidate?.lineFields).toEqual({
      repositories: [
        { name: 'acme/api', setup: 'npm ci', image: 'ghcr.io/acme/api:next' },
      ],
    });
    expect(candidate?.station).not.toHaveProperty('runners');

    const rejected = (await bearing(planToken)
      .post(`${teamPath()}/replay-checks`, {
        ...checkBody(live),
        line: { repositories: [{ name: '' }] },
      })
      .expect(422)) as Answer<Problem>;
    expect(rejected.body.errors[0].path).toMatch(/^line\.repositories/);

    await bearing(planToken)
      .post(`${teamPath()}/replay-checks`, checkBody({ ...live, passesTo: [] }))
      .expect(201);
  });

  it('compares checks started together against the one baseline that comes, and wants a new one once the live station is scored differently', async () => {
    const raced = new Date();
    const race = await createSet([
      originals[0],
      originals[2],
      await anOriginal(),
    ]);

    const [one, two] = await Promise.all([
      startCheck(planned({ prompt: 'Build it, racing.' })),
      startCheck(planned({ prompt: 'Build it, racing too.' })),
    ]);
    const shared = await baselineOf(one);

    expect(await baselineOf(two)).toBe(shared);
    expect(
      (
        await db
          .select()
          .from(schema.replay)
          .where(eq(schema.replay.setId, race))
      ).filter((each) => each.baseline && each.startedAt >= raced),
    ).toHaveLength(1);

    await db
      .update(schema.station)
      .set({ check: 'npm run test:all' })
      .where(eq(schema.station.id, BUILD));
    try {
      const rescored = await startCheck(
        planned({ prompt: 'Build it, rescored.' }),
      );
      const fresh = await baselineOf(rescored);

      expect(fresh).not.toBe(shared);
      expect((await readCheck(one.id)).baselineReplayId).toBe(shared);
    } finally {
      await db
        .update(schema.station)
        .set({ check: 'npm test' })
        .where(eq(schema.station.id, BUILD));
    }
  });

  it('starts one check when two ask for the same change at once, and answers it to both', async () => {
    await createSet([originals[0], originals[2], await anOriginal()]);

    const snapshots = app.get(LiveCandidates);
    const keep = snapshots.kept.bind(snapshots);
    const asked: string[] = [];
    let bothAsked = (): void => undefined;
    const overlapping = new Promise<void>((resolve) => {
      bothAsked = resolve;
    });
    // Neither goes on to write its check before both have looked for one and found none.
    const keeping = vi
      .spyOn(snapshots, 'kept')
      .mockImplementation(async (candidate) => {
        if (candidate.kind === 'planned') {
          asked.push(candidate.id.value);
          if (asked.length === 2) {
            bothAsked();
          }
          await overlapping;
        }

        return keep(candidate);
      });

    onTestFinished(() => keeping.mockRestore());

    const change = checkBody(planned({ prompt: 'Build it, asked twice.' }));
    const both = await Promise.all(
      [1, 2].map(() =>
        bearing(planToken).post(`${teamPath()}/replay-checks`, change),
      ),
    );
    const [one, two] = both.map((each) => bodyOf<CheckRead>(each));

    expect(asked).toHaveLength(2);
    expect(
      await db
        .select({ id: schema.replayCheck.id })
        .from(schema.replayCheck)
        .where(inArray(schema.replayCheck.candidateId, asked)),
    ).toEqual([{ id: one.id }]);
    expect(
      await db
        .select({ id: schema.replayCandidate.id })
        .from(schema.replayCandidate)
        .where(inArray(schema.replayCandidate.id, asked)),
    ).toEqual([{ id: one.candidateId }]);
    expect(both.map((each) => each.status).sort((a, b) => a - b)).toEqual([
      200, 201,
    ]);
    expect(two.id).toBe(one.id);
  });

  it('is undecided, saying so, once the baseline it found is gone and none can come', async () => {
    await createSet([originals[0], await anOriginal()]);
    const check = await startCheck(planned({ prompt: 'Build it, baseless.' }));
    const baseline = await baselineOf(check);

    await eventually(async () => {
      const row = firstOf(
        await db
          .select()
          .from(schema.replayCheck)
          .where(eq(schema.replayCheck.id, check.id)),
      );

      return row?.baseline === 'found';
    });
    await endReplay(baseline, () => true);
    await db.delete(schema.replay).where(eq(schema.replay.id, baseline));
    await endReplay(check.replayId, () => true);

    expect(await readCheck(check.id)).toMatchObject({
      result: 'undecided',
      undecidedBecause: 'no-baseline',
      baselineReplayId: null,
    });
  });

  it('is stopped by those who may plan: its replay and the baseline it started stop, and it ends undecided, saying someone asked', async () => {
    startingNoRuns();
    await createSet([originals[0], await anOriginal()]);
    const check = await startCheck(
      planned({ prompt: 'Build it, until told.' }),
    );
    const baseline = await baselineOf(check);
    const stop = `${teamPath()}/replay-checks/${check.id}/stop`;

    await bearing(readToken).post(stop, {}, null).expect(403);
    await http()
      .post(stop)
      .set(TEST_USER_HEADER, stranger)
      .send({})
      .expect(404);

    const stopped = bodyOf<
      CheckRead & {
        candidate: { state: string; stoppedBecause: string | null };
        baseline: { state: string; stoppedBecause: string | null };
      }
    >(await bearing(planToken).post(stop, {}, null).expect(200));

    expect(stopped).toMatchObject({
      result: 'undecided',
      undecidedBecause: 'stopped',
      baselineReplayId: baseline,
      candidate: { state: 'stopped', stoppedBecause: 'requested' },
      baseline: { state: 'stopped', stoppedBecause: 'requested' },
    });
    expect(
      (
        await db
          .select()
          .from(schema.configurationChange)
          .where(eq(schema.configurationChange.resourceId, check.id))
          .orderBy(schema.configurationChange.seq)
      ).map((each) => [each.resource, each.action]),
    ).toEqual([
      ['replay-check', 'created'],
      ['replay-check', 'updated'],
    ]);
    await bearing(planToken).post(stop, {}, null).expect(409);
  });

  it('stops a check that waits only for a baseline an earlier check, already stopped, would otherwise pick up (R9-5a)', async () => {
    startingNoRuns();
    await createSet([originals[0], await anOriginal()]);
    const first = await startCheck(planned({ prompt: 'Build it, first.' }));
    const firstBaseline = await baselineOf(first);

    await endReplay(first.replayId, () => true);
    await bearing(planToken)
      .post(`${teamPath()}/replay-checks/${first.id}/stop`, {}, null)
      .expect(200);

    const second = await startCheck(planned({ prompt: 'Build it, second.' }));
    // The stopped baseline is no baseline for a new check, so it starts its own.
    const secondBaseline = await eventually(async () => {
      const found = (await readCheck(second.id)).baselineReplayId;

      return found !== firstBaseline && found;
    });

    await eventually(async () => {
      const row = firstOf(
        await db
          .select()
          .from(schema.replayCheck)
          .where(eq(schema.replayCheck.id, second.id)),
      );

      return row?.baseline === 'found';
    });
    await endReplay(second.replayId, () => true);

    const stopped = bodyOf<
      CheckRead & {
        baseline: { state: string };
        stopNote: string | null;
      }
    >(
      await bearing(planToken)
        .post(`${teamPath()}/replay-checks/${second.id}/stop`, {}, null)
        .expect(200),
    );

    expect(stopped).toMatchObject({
      result: 'undecided',
      undecidedBecause: 'stopped',
      baselineReplayId: secondBaseline,
      baseline: { state: 'stopped' },
      stopNote: null,
    });
    expect(await readCheck(first.id)).toMatchObject({
      result: 'undecided',
      undecidedBecause: 'stopped',
      baselineReplayId: firstBaseline,
    });
  });

  it('stops only a check’s own runs while another running check measures against its baseline, and says so (R9-5a)', async () => {
    startingNoRuns();
    await createSet([originals[2], await anOriginal()]);
    // Of two pull requests, so the later does not supersede the earlier.
    const [one, two] = await Promise.all([
      startCheck(planned({ prompt: 'Build it, sharing.' }), 51),
      startCheck(planned({ prompt: 'Build it, sharing too.' }), 52),
    ]);
    const shared = await baselineOf(one);

    expect(await baselineOf(two)).toBe(shared);

    type Stopped = CheckRead & {
      candidate: { state: string };
      baseline: { state: string };
      stoppedAt: string | null;
      stopNote: string | null;
    };
    const stopOf = async (id: string) =>
      bodyOf<Stopped>(
        await bearing(planToken)
          .post(`${teamPath()}/replay-checks/${id}/stop`, {}, null)
          .expect(200),
      );

    const first = await stopOf(one.id);

    expect(first).toMatchObject({
      result: 'undecided',
      undecidedBecause: 'stopped',
      candidate: { state: 'stopped' },
      stopNote: 'Its baseline keeps running for another check.',
    });
    expect(first.baseline.state).not.toBe('stopped');
    expect(first.stoppedAt).not.toBeNull();
    expect((await readCheck(two.id)).result).toBe('running');
    expect(await stopOf(two.id)).toMatchObject({
      result: 'undecided',
      undecidedBecause: 'stopped',
      candidate: { state: 'stopped' },
      baseline: { state: 'stopped' },
      stopNote: null,
    });
  });

  it('is stopped while its runs start, although its replay and its baseline are saved again and again', async () => {
    startingNoRuns();
    await createSet([originals[0], await anOriginal()]);
    const check = await startCheck(
      planned({ prompt: 'Build it, starting still.' }),
    );
    const baseline = await baselineOf(check);
    const stop = () =>
      bearing(planToken)
        .post(`${teamPath()}/replay-checks/${check.id}/stop`, {}, null)
        .then((answer) => answer);

    const answer = await whileSaved(app, check.replayId, () =>
      whileSaved(app, present(baseline), stop),
    );

    expect(answer.status).toBe(200);
    expect(bodyOf(answer)).toMatchObject({
      result: 'undecided',
      undecidedBecause: 'stopped',
      candidate: { state: 'stopped', stoppedBecause: 'requested' },
      baseline: { state: 'stopped', stoppedBecause: 'requested' },
      stopNote: null,
    });
  });

  it('starts no baseline for a check whose stop is waiting for a save of its replay, and keeps no config for it', async () => {
    startingNoRuns();
    const starting = app.get(StartWantedBaseline);
    const start = starting.requested.bind(starting);
    const asked: ReplayBaselineRequested[] = [];
    const deliveries = vi
      .spyOn(starting, 'requested')
      .mockImplementation(async (event) => {
        asked.push(event);
      });
    const ensuring = vi
      .spyOn(app.get(EnsureCheckBaselines), 'processDue')
      .mockResolvedValue();

    onTestFinished(() => {
      deliveries.mockRestore();
      ensuring.mockRestore();
    });

    await createSet([originals[2], await anOriginal()]);
    const check = await startCheck(
      planned({ prompt: 'Build it, stopped before its baseline.' }),
      63,
    );
    const wanted = await eventually(async () =>
      asked.find((each) => each.replayId.value === check.replayId),
    );

    const [answer] = await duringASave(
      app,
      check.replayId,
      { stops: 1, starts: 1 },
      async (stopsWait) => {
        const stopping = bearing(planToken)
          .post(`${teamPath()}/replay-checks/${check.id}/stop`, {}, null)
          .then((each) => each);

        await stopsWait();

        return Promise.all([stopping, start(wanted)]);
      },
    );

    expect(answer.status).toBe(200);
    expect(
      await db
        .select({ id: schema.replay.id })
        .from(schema.replay)
        .where(eq(schema.replay.id, wanted.baselineId.value)),
    ).toEqual([]);
    expect(
      await db
        .select({ id: schema.replayCandidate.id })
        .from(schema.replayCandidate)
        .where(eq(schema.replayCandidate.id, wanted.candidateId.value)),
    ).toEqual([]);
  });

  it('ends a check that a second push replaces before its replay exists, and starts no replay for it afterwards', async () => {
    startingNoRuns();
    await createSet([originals[1], await anOriginal()]);
    const starting = app.get(StartCheckReplays);
    const start = starting.replayOf.bind(starting);
    // The request and its delivery both start the replay; neither gets to it here.
    const starts = vi.spyOn(starting, 'replayOf').mockResolvedValue();

    onTestFinished(() => starts.mockRestore());

    const pushed = async (prompt: string) =>
      bodyOf<CheckRead>(
        await bearing(planToken)
          .post(
            `${teamPath()}/replay-checks`,
            checkBody(planned({ prompt }), 64),
          )
          .expect(201),
      );
    const first = await pushed('Build it, pushed once.');
    const second = await pushed('Build it, pushed twice.');

    await eventually(
      async () => (await readCheck(first.id)).result === 'undecided',
    );
    await start(
      ReplayCheckId.of(first.id),
      ChangeActor.spotlight(team.workspaceId),
    );

    expect(await readCheck(first.id)).toMatchObject({
      result: 'undecided',
      undecidedBecause: 'stopped',
      stoppedAt: null,
      candidate: { state: null, stoppedBecause: 'superseded' },
    });
    expect((await readCheck(second.id)).result).toBe('running');
    expect(
      await db
        .select({ id: schema.replay.id })
        .from(schema.replay)
        .where(eq(schema.replay.id, first.replayId)),
    ).toEqual([]);
  });

  it('answers a push that comes back and stops no other check, checks a replaced one anew only once, however often it is asked, and starts nothing for an older push', async () => {
    startingNoRuns();
    await createSet([originals[1], await anOriginal()]);
    await db
      .update(schema.line)
      .set({ source: { repository: 'acme/platform', path: 'delivery.tf' } })
      .where(eq(schema.line.id, DELIVERY));
    let head = '';
    const ofBase = 'b'.repeat(40);
    const heads = app.get<PullRequestHeadsPort>(PULL_REQUEST_HEADS);
    const reads = [
      vi.spyOn(heads, 'headOf').mockImplementation(async (_, at) => {
        expect(at.number).toBe(65);

        return { commit: head, merged: null };
      }),
      vi.spyOn(heads, 'lastSharedBy').mockResolvedValue('0'.repeat(40)),
      vi
        .spyOn(heads, 'isOnBaseOrDefault')
        .mockImplementation(async (_, _at, commit) => commit === ofBase),
    ];
    const commitOf = (key: string) => key.replaceAll('-', '').padEnd(40, '0');
    const asked = async (prompt: string, key: string, status = 201) =>
      bodyOf<CheckRead>(
        await bearing(planToken)
          .post(
            `${teamPath()}/replay-checks`,
            {
              ...checkBody(planned({ prompt })),
              reference: { commit: commitOf(key), pullRequest: 65 },
            },
            key,
          )
          .expect(status),
      );
    const overtaken = async (prompt: string, key: string, known?: string) => {
      const asking = bearing(planToken).post(
        `${teamPath()}/replay-checks`,
        {
          ...checkBody(planned({ prompt })),
          reference: { commit: commitOf(key), pullRequest: 65 },
        },
        key,
      );

      return bodyOf<Problem>(
        await (
          known === undefined
            ? asking
            : asking.set('Spotlight-Known-Problems', known)
        ).expect(409),
      );
    };
    const pushed = (prompt: string, key: string, status = 201) => {
      head = commitOf(key);

      return asked(prompt, key, status);
    };
    const [one, other] = ['Build it, there.', 'Build it, and back.'];
    const [oneKey, otherKey] = [randomUUID(), randomUUID()];
    const first = await pushed(one, oneKey);

    await replayStarted(first.replayId);
    const baseline = present(await baselineOf(first));
    await endReplay(first.replayId, () => true);
    await endReplay(baseline, () => true);
    expect((await readCheck(first.id)).result).toBe('passed');

    const between = await pushed(other, otherKey);
    await replayStarted(between.replayId);

    // An old CI job of the first push runs again.
    expect(await asked(one, oneKey)).toMatchObject({ id: first.id });
    expect((await readCheck(between.id)).result).toBe('running');

    const back = await pushed(one, randomUUID(), 200);

    expect(back).toMatchObject({ id: first.id, reused: true });
    expect((await readCheck(between.id)).result).toBe('running');

    await pushed('Build it, elsewhere.', randomUUID());
    await eventually(
      async () => (await readCheck(between.id)).result === 'undecided',
    );
    expect(await readCheck(between.id)).toMatchObject({
      candidate: { stoppedBecause: 'superseded' },
    });

    // An older push starts no check in place of the one that was replaced, and a CLI from before this answer gets one it knows.
    const refused = {
      status: 409,
      detail: `Commit ${commitOf(otherKey).slice(0, 7)} is not the newest push of PR #65. There is a newer push, so Spotlight started no check for this commit.`,
    };

    expect(await overtaken(other, otherKey)).toMatchObject({
      ...refused,
      type: 'urn:spotlight:problem:no-runs-to-replay',
    });
    expect(
      await overtaken(other, otherKey, 'one-more, not-newest-push'),
    ).toMatchObject({
      ...refused,
      type: 'urn:spotlight:problem:not-newest-push',
    });
    expect((await readCheck(first.id)).result).toBe('passed');

    const again = await Promise.all([1, 2].map(() => pushed(other, otherKey)));

    expect(again[0].id).not.toBe(between.id);
    expect(again[1].id).toBe(again[0].id);
    expect((await readCheck(again[0].id)).result).toBe('running');
    expect(await pushed(one, oneKey)).toMatchObject({ id: first.id });
    expect((await readCheck(again[0].id)).result).toBe('running');

    // Some CI jobs name the last commit of the base branch, which is no older push.
    expect(
      (
        await bearing(planToken)
          .post(
            `${teamPath()}/replay-checks`,
            {
              ...checkBody(planned({ prompt: 'Build it, on a comment.' })),
              reference: { commit: ofBase, pullRequest: 65 },
            },
            randomUUID(),
          )
          .expect(201)
      ).status,
    ).toBe(201);

    for (const each of reads) {
      each.mockRestore();
    }
    await db
      .update(schema.line)
      .set({ source: null })
      .where(eq(schema.line.id, DELIVERY));
  });

  it('lets a push look again whose place is taken while its check answers again', async () => {
    startingNoRuns();
    await createSet([originals[1], await anOriginal()]);
    const checkedAs = async (prompt: string, commit: string) =>
      bodyOf<CheckRead>(
        await bearing(planToken)
          .post(
            `${teamPath()}/replay-checks`,
            {
              ...checkBody(planned({ prompt })),
              reference: { commit, pullRequest: 66 },
            },
            randomUUID(),
          )
          .expect(201),
      );
    const first = await checkedAs('Build it, first.', COMMIT);

    await replayStarted(first.replayId);
    const baseline = present(await baselineOf(first));
    await endReplay(first.replayId, () => true);
    await endReplay(baseline, () => true);

    const running = await checkedAs('Build it, second.', 'e'.repeat(40));
    await replayStarted(running.replayId);

    const checks = app.get(DrizzleReplayCheckRepository);
    const sets = app.get(DrizzleReplaySetRepository);

    // Nothing else saves a check once it knows its baseline, so only the one written below can take the place of the push.
    await eventually(async () => {
      await app.get(EnsureCheckBaselines).processDue();

      return (await checks.ofPullRequest(StationId.of(BUILD), 66)).every(
        (each) => !each.awaitsBaseline,
      );
    });

    const push = AskedPush.of(
      PlannedRef.of({ commit: COMMIT, pullRequest: 66 }),
      'newest',
      await checks.ofPullRequest(StationId.of(BUILD), 66),
    );
    const [row] = await db
      .select()
      .from(schema.replayCheck)
      .where(eq(schema.replayCheck.id, running.id));

    let hasCome = false;

    await expect(
      whileACheckIsWritten(
        app,
        {
          ...present(row),
          id: randomUUID(),
          replayId: null,
          change: 'c'.repeat(64),
          referenceCommit: 'f'.repeat(40),
          createdAt: new Date(present(row).createdAt.getTime() + 1000),
        },
        (comesToTheSet) =>
          new StopSupersededChecks(
            checks,
            partial<ReplaySetRepository>({
              locked: (id) => {
                hasCome = true;
                comesToTheSet();

                return sets.locked(id);
              },
            }),
            app.get(DrizzleReplayRepository),
            app.get(CheckEvaluations),
            app.get<ClockPort>(CLOCK),
            app.get<TransactionPort>(TRANSACTION),
          ).answersAgain(ReplayCheckId.of(first.id), push),
      ),
    ).rejects.toThrow(ReplayCheckReplacedError);
    expect(hasCome).toBe(true);

    expect((await readCheck(running.id)).result).toBe('running');
  });

  it('leaves no baseline running when the two checks that share it are stopped at the same time', async () => {
    startingNoRuns();
    await createSet([originals[1], await anOriginal()]);
    const [one, two] = await Promise.all([
      startCheck(planned({ prompt: 'Build it, both.' }), 61),
      startCheck(planned({ prompt: 'Build it, both stopped.' }), 62),
    ]);
    const shared = present(await baselineOf(one));

    expect(await baselineOf(two)).toBe(shared);

    const answers = await duringASave(app, shared, { stops: 2 }, () =>
      Promise.all(
        [one, two].map((each) =>
          bearing(planToken)
            .post(`${teamPath()}/replay-checks/${each.id}/stop`, {}, null)
            .then((answer) => answer),
        ),
      ),
    );

    expect(answers.map((each) => each.status)).toEqual([200, 200]);
    expect(
      firstOf(
        await db
          .select({ state: schema.replay.state })
          .from(schema.replay)
          .where(eq(schema.replay.id, shared)),
      )?.state,
    ).toBe('stopped');
  });

  it('replays a change to the memory sets of the station as planned, never as dependency-changed, and keeps checks of other memories apart', async () => {
    const live = {
      key: 'build',
      name: 'Build',
      kind: 'work',
      harness: 'claude-code',
      prompt: 'Build it.',
      check: 'make test',
      diffs: false,
      decisions: false,
      memories: false,
      passesTo: ['ship'],
    };
    const withMemories = (memories: readonly object[]) => ({
      ...checkBody(live, 77),
      changed: { memories },
    });
    const started = async (memories: readonly object[]) => {
      const check = bodyOf<CheckRead>(
        await bearing(planToken)
          .post(`${teamPath()}/replay-checks`, withMemories(memories))
          .expect(201),
      );

      await replayStarted(check.replayId);

      return check;
    };

    const retries = await started([
      {
        line: 'delivery',
        files: { 'upload-retries': 'Uploads retry in the request.\n' },
      },
    ]);
    const removed = await started([
      { files: null, removed: true },
      {
        line: 'delivery',
        files: { 'upload-retries': 'Uploads never retry.\n' },
      },
    ]);
    const stored = present(
      firstOf(
        await db
          .select({ plannedMemories: schema.replayCandidate.plannedMemories })
          .from(schema.replayCandidate)
          .where(eq(schema.replayCandidate.id, retries.candidateId)),
      ),
    );

    expect(removed.id).not.toBe(retries.id);
    expect(removed.candidateId).not.toBe(retries.candidateId);
    expect(stored.plannedMemories).toEqual([
      {
        line: 'delivery',
        station: null,
        files: { 'upload-retries': 'Uploads retry in the request.\n' },
      },
    ]);

    const invalid = (await bearing(planToken)
      .post(
        `${teamPath()}/replay-checks`,
        withMemories([{ line: 'delivery', files: { retries: '' } }]),
      )
      .expect(422)) as Answer<Problem>;

    expect(invalid.body.errors).toEqual([
      expect.objectContaining({ path: 'changed.memories[0].files.retries' }),
    ]);

    const twice = (await bearing(planToken)
      .post(
        `${teamPath()}/replay-checks`,
        withMemories([
          { line: 'delivery', files: { retries: 'Retry.\n' } },
          { line: 'delivery', files: null, removed: true },
        ]),
      )
      .expect(422)) as Answer<Problem>;

    expect(JSON.stringify(twice.body)).toContain(
      'must change each memory set once',
    );
  });

  it('are no longer listed per set, and the line shows its threshold', async () => {
    await bearing(readToken)
      .get(`${teamPath()}/replay-sets/${keptSetId}/replay-checks`)
      .expect(404);

    const lines = bodyOf<{ id: string; replayCheck: unknown }[]>(
      await owner().get(`${teamPath()}/lines`).expect(200),
    );
    expect(lines.find((each) => each.id === DELIVERY)?.replayCheck).toEqual(
      LIVE_CHECK,
    );
  });
});

describe('a stored replay check', () => {
  it('keeps the search replays it reuses, and no replay of its own when they cover every run', async () => {
    const checks = app.get(DrizzleReplayCheckRepository);
    const set = present(
      await app.get(DrizzleReplaySetRepository).find(ReplaySetId.of(keptSetId)),
    );
    const first = present(firstOf(set.runs));
    const rest = set.runs.slice(1);
    const reused = ReusedReplays.of({
      seed: ReplayId.of(randomUUID()),
      parts: [
        { replayId: ReplayId.of(randomUUID()), runs: [first] },
        { replayId: ReplayId.of(randomUUID()), runs: rest },
      ],
    });
    const started = ReplayCheck.start({
      id: ReplayCheckId.of(randomUUID()),
      station: set.station,
      stationKey: 'build',
      setId: set.id,
      setEntries: SetEntriesDigest.of('f'.repeat(64)),
      attempt: 99,
      candidateId: CandidateId.of(randomUUID()),
      replayId: ReplayId.of(randomUUID()),
      setRuns: set.runs,
      reused,
      ref: PlannedRef.of({ pullRequest: 4242 }),
      liveFingerprint: StationFingerprint.of('a'.repeat(64)),
      candidateFingerprint: StationFingerprint.of('b'.repeat(64)),
      liveHashes: StationHashes.of({
        behaviour: 'c'.repeat(64),
        scoring: 'd'.repeat(64),
      }),
      candidateHashes: StationHashes.of({
        behaviour: 'e'.repeat(64),
        scoring: 'd'.repeat(64),
      }),
      threshold: ReplayThreshold.of({
        maxRegressions: 0,
        ceiling: 5,
        currency: 'USD',
        minGain: 0.1,
      }),
      repeats: 1,
      scoringPinnedToLive: [],
      createdAt: new Date(),
      by: ChangeActor.spotlight(set.workspaceId),
    });

    await checks.add(started);

    const found = await checks.find(started.id);

    expect(found?.replayId).toBeNull();
    expect(found?.reused?.seed.value).toBe(reused.seed.value);
    expect(
      found?.reused?.parts.map((each) => [
        each.replayId.value,
        each.runs.map((run) => run.value),
      ]),
    ).toEqual(
      reused.parts.map((each) => [
        each.replayId.value,
        each.runs.map((run) => run.value),
      ]),
    );
  });
});
