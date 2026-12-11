import { randomUUID } from 'node:crypto';

import {
  type GitCall,
  REPOSITORY_GIT,
} from '@github/application/ports/repository-git.port';
import { WORKSPACE_CONNECTIONS } from '@github/application/ports/workspace-connections.port';
import { LINES, type LinesPort } from '@lines/application/ports/lines.port';
import type { INestApplication } from '@nestjs/common';
import type { DrizzleDatabase } from '@platform/persistence/drizzle/drizzle.client';
import { DRIZZLE } from '@platform/persistence/drizzle/drizzle.constants';
import {
  RUNS as REPLAYS_RUNS,
  type RunsPort as ReplaysRunsPort,
  type ReplayTrialRun,
} from '@replays/application/ports/runs.port';
import {
  STATION_TRIALS,
  type StationTrialsPort,
} from '@replays/application/ports/station-trials.port';
import { CancelReplayRuns } from '@replays/application/services/cancel-replay-runs.service';
import { CorrectedAtTheirAsk } from '@replays/application/services/corrected-at-their-ask.service';
import { DeleteReplayRunDecisions } from '@replays/application/services/delete-replay-run-decisions.service';
import {
  ReplayRunDispatch,
  type ReplayRunOrder,
} from '@replays/application/services/replay-run-dispatch.service';
import {
  ReplayRunDecision,
  type ReplayRunOwner,
} from '@replays/domain/aggregates/replay-run-decision.aggregate';
import type { Replay } from '@replays/domain/aggregates/replay.aggregate';
import { ReplayDeleted } from '@replays/domain/events/replay-deleted.event';
import { aReplay } from '@replays/domain/replays.fake-spec';
import type { ReplayRepository } from '@replays/domain/repositories/replay.repository';
import { ReplayId } from '@replays/domain/value-objects/replay-id.vo';
import { StationBlock } from '@replays/domain/value-objects/station-block.vo';
import { DrizzleReplayRunDecisionRepository } from '@replays/infrastructure/persistence/drizzle/repositories/replay-run-decision.repository';
import { DrizzleReplayRepository } from '@replays/infrastructure/persistence/drizzle/repositories/replay.repository';
import type { RunOrderContract } from '@runs/application/contracts/run-order.contract';
import { RUNS, type RunsPort } from '@runs/application/ports/runs.port';
import {
  WORKING_COPY_ARCHIVE_STORE,
  type WorkingCopyArchiveStorePort,
} from '@runs/application/ports/working-copy-archive-store.port';
import { RunOrderConflictError } from '@runs/domain/exceptions/run-order-conflict.error';
import { firstOf } from '@shared-kernel/domain/item-at';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import { Repository } from '@shared-kernel/domain/value-objects/repository.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import {
  ATTACHMENT_STORE,
  type AttachmentStorePort,
} from '@work/application/ports/attachment-store.port';
import { Attachment } from '@work/domain/value-objects/attachment.vo';
import { BriefedTask } from '@work/domain/value-objects/briefed-task.vo';
import { DrizzleTaskRepository } from '@work/infrastructure/persistence/drizzle/repositories/task.repository';
import { and, eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { type Answer, openApp, served, TEST_USER_HEADER } from './support/app';
import { bodyOf } from './support/body';
import { insertRuns } from './support/ended-runs';
import { eventually } from './support/eventually';
import { overriding } from './support/overriding';
import { writtenStation } from './support/replays';
import { deleteRunnersOf } from './support/runners';
import { aDispatch, requestedByTask } from './support/runs';
import * as schema from './support/schema';
import { insertStations } from './support/stations';
import { createTeam } from './support/team';

const HOST = `host-replay-${randomUUID().slice(0, 8)}`;
const IMAGE = 'ghcr.io/acme/runner:main';
const POOL_TOKEN = `${'p'.repeat(8)}${randomUUID().replaceAll('-', '')}`;
const DELIVERY = randomUUID();
const BUILD = randomUUID();
const SHIP = randomUUID();
const BASE_COMMIT = '9b1d3f5a7c9e1b3d5f7a9c1e3b5d7f9a1c3e5b7d';
const COMMIT = '4f7c2a9e1b3d5f8a0c6e2b4d7f9a1c3e5b8d0f2a';

const attachmentStore = partial<AttachmentStorePort>({
  received: async () => [],
  stored: async () => true,
  taken: async () => undefined,
  open: async () => ({
    bytes: new Uint8Array([1, 2, 3, 4]),
    contentType: 'image/png',
  }),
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
let memoryHandle: number;
let memoryId: string;

const http = () => served(app);

const runner = (token: string) => ({
  get: (path: string) =>
    http().get(path).set('Authorization', `Bearer ${token}`),
  post: (path: string, body?: object) =>
    http()
      .post(path)
      .set('Authorization', `Bearer ${token}`)
      .send(body ?? {}),
});

interface Original {
  readonly taskId: string;
  readonly runId: string;
  readonly archiveId: string;
  readonly briefedFile: string;
  readonly laterFile: string;
  readonly startedAt: Date;
}

interface Claimed {
  readonly id: string;
  readonly attempt: number;
  readonly spec: Record<string, unknown>;
}

const anOriginal = async (): Promise<Original> => {
  const taskId = randomUUID();
  const runId = randomUUID();
  const archiveId = randomUUID();
  const briefedFile = randomUUID();
  const laterFile = randomUUID();
  const at = new Date();

  await db.insert(schema.task).values({
    id: taskId,
    branch: `feat/test-${taskId}`,
    openedFrom: 'person',
    workspaceId: team.workspaceId.value,
    stationId: BUILD,
    title: 'Drain the queue',
    description: 'It stalls on restart.',
    originStationId: BUILD,
    createdById: team.owner.value,
    assigneeId: team.owner.value,
  });
  await db.insert(schema.taskAttachment).values(
    [briefedFile, laterFile].map((id, place) => ({
      id,
      taskId,
      place,
      name: `queue-${place}.png`,
      contentType: 'image/png',
      size: 4,
    })),
  );
  await insertRuns(db, {
    id: runId,
    workspaceId: team.workspaceId.value,
    ...requestedByTask(taskId, { teamId: team.teamId.value }),
    harness: 'claude-code',
    state: 'completed',
    endedAt: new Date(),
    exitCode: 0,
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
    startedFromCheckouts: [{ path: 'api', commit: COMMIT, base: BASE_COMMIT }],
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
        attachments: [
          Attachment.of({
            id: briefedFile,
            name: 'queue-0.png',
            contentType: 'image/png',
            size: 4,
          }),
        ],
        notes: [],
        openReviewComments: [],
      }).parts,
      briefedMemories: {
        briefed: [{ id: memoryId, handle: `M-${memoryHandle}` }],
        omitted: [],
      },
      endedAt: new Date(),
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

  return { taskId, runId, archiveId, briefedFile, laterFile, startedAt: at };
};

const anEndedStationRun = async (
  orderedAt: Date,
  endedAt: Date,
): Promise<string> => {
  const taskId = randomUUID();
  const runId = randomUUID();

  await db.insert(schema.task).values({
    id: taskId,
    branch: `feat/test-${taskId}`,
    openedFrom: 'person',
    workspaceId: team.workspaceId.value,
    stationId: SHIP,
    title: 'Drain another queue',
    description: 'It stalls too.',
    originStationId: BUILD,
    createdById: team.owner.value,
    assigneeId: team.owner.value,
  });
  await insertRuns(db, {
    id: runId,
    workspaceId: team.workspaceId.value,
    ...requestedByTask(taskId, { teamId: team.teamId.value }),
    harness: 'claude-code',
    state: 'completed',
    exitCode: 0,
    queuedAt: orderedAt,
    endedAt,
    spec: {
      command: { executable: 'claude-agent-acp', args: [] },
      briefing: 'Drain another queue.',
      handover: { options: ['ship', 'review'], noteLimit: 0 },
      resume: {},
    },
  });
  await db.insert(schema.dispatch).values(
    aDispatch({
      runId,
      workspaceId: team.workspaceId.value,
      teamId: team.teamId.value,
      taskId,
      stationId: BUILD,
      orderedAt,
      endedAt,
    }),
  );

  return runId;
};

const replayOrderOf = async (
  original: Original,
  run: RunId,
): Promise<ReplayRunOrder> => {
  const line = await app
    .get<LinesPort>(LINES)
    .findByStation(StationId.of(BUILD));

  if (!line) {
    throw new Error('the delivery line is not there');
  }

  return {
    run,
    owner: ownerOf(),
    original: RunId.of(original.runId),
    lineId: LineId.of(line.id),
    stationId: StationId.of(BUILD),
    block: StationBlock.of({
      ...(await writtenStation(app, DELIVERY, 'build')),
      prompt: 'Replay this, and say what you would change.',
    }),
    line: null,
    answer: null,
  };
};

const ownerOf = () => ({
  workspaceId: team.workspaceId,
  teamId: team.teamId,
  replayId: ReplayId.of(randomUUID()),
});

const standingReplays = partial<Pick<ReplayRepository, 'find'>>({
  find: async () => partial<Replay>({}),
});

const dispatchOver = (
  runs: ReplaysRunsPort,
  over: {
    readonly replays?: Pick<ReplayRepository, 'find'>;
    readonly trials?: StationTrialsPort;
  } = {},
) =>
  new ReplayRunDispatch(
    app.get(DrizzleReplayRunDecisionRepository),
    over.replays ?? standingReplays,
    over.trials ?? app.get<StationTrialsPort>(STATION_TRIALS),
    runs,
    app.get(CorrectedAtTheirAsk),
  );

const replayed = async (original: Original): Promise<string> => {
  const run = RunId.of(randomUUID());
  const queued = await dispatchOver(
    app.get<ReplaysRunsPort>(REPLAYS_RUNS),
  ).dispatch(await replayOrderOf(original, run));

  if (!queued.queued) {
    throw new Error(`the replay was not queued: ${queued.unreplayableReason}`);
  }

  return run.value;
};

const claimed = async (
  replayId: string,
): Promise<{ token: string; run: Claimed }> => {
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

  const assignment = bodyOf<{ token: string; work: { run: Claimed } }>(
    await http()
      .post('/api/hosts/claim')
      .set('Authorization', `Bearer ${POOL_TOKEN}`)
      .send({ host: HOST, image: IMAGE })
      .expect(200),
  );

  expect(assignment.work.run.id).toBe(replayId);

  return { token: assignment.token, run: assignment.work.run };
};

const aClaimedReplay = async () => {
  const original = await anOriginal();
  const replayId = await replayed(original);
  const { token, run } = await claimed(replayId);

  return { original, replayId, token, run };
};

const runRow = async (runId: string) => {
  const row = firstOf(
    await db.select().from(schema.run).where(eq(schema.run.id, runId)),
  );

  return row;
};

const dispatchRow = async (runId: string) => {
  const row = firstOf(
    await db
      .select()
      .from(schema.dispatch)
      .where(eq(schema.dispatch.id, runId)),
  );

  return row;
};

const taskRow = async (taskId: string) => {
  const row = firstOf(
    await db.select().from(schema.task).where(eq(schema.task.id, taskId)),
  );

  return row;
};

const notesOf = (taskId: string) =>
  db.select().from(schema.taskNote).where(eq(schema.taskNote.taskId, taskId));

const published = (kind: string, runId: string) =>
  db
    .select({ payload: schema.eventOutbox.payload })
    .from(schema.eventOutbox)
    .where(
      and(
        eq(schema.eventOutbox.kind, kind),
        sql`${schema.eventOutbox.payload} ->> 'runId' = ${runId}`,
      ),
    );

const untilDelivered = (runId: string) =>
  eventually(async () => {
    const pending = await db
      .select({ subscriber: schema.eventDelivery.subscriber })
      .from(schema.eventDelivery)
      .innerJoin(
        schema.eventOutbox,
        eq(schema.eventOutbox.id, schema.eventDelivery.eventId),
      )
      .where(
        and(
          sql`${schema.eventDelivery.deliveredAt} IS NULL`,
          sql`(${schema.eventOutbox.payload} ->> 'runId' = ${runId} OR ${schema.eventOutbox.payload} -> 'runId' ->> 'value' = ${runId})`,
        ),
      );
    const delivered = await db
      .select({ subscriber: schema.eventDelivery.subscriber })
      .from(schema.eventDelivery)
      .innerJoin(
        schema.eventOutbox,
        eq(schema.eventOutbox.id, schema.eventDelivery.eventId),
      )
      .where(
        and(
          eq(schema.eventOutbox.kind, 'run.ended'),
          sql`${schema.eventOutbox.payload} -> 'runId' ->> 'value' = ${runId}`,
          sql`${schema.eventDelivery.deliveredAt} IS NOT NULL`,
        ),
      );

    return pending.length === 0 && delivered.length > 0;
  });

const inboxHas = async (taskId: string): Promise<boolean> =>
  bodyOf<{ readonly items: { taskId: string }[] }>(
    await http()
      .get(`/api/workspaces/${team.slug}/inbox`)
      .set(TEST_USER_HEADER, team.owner.value)
      .expect(200),
  ).items.some((each) => each.taskId === taskId);

const finishing = (next: string) => ({
  exitCode: 0,
  outcome: 'ended',
  handover: { next, note: 'Done here.' },
  sessionId: 'session_1',
  archived: true,
});

// The line's runs and trials check out a repository, which needs a workspace connected to GitHub.
const connectedToGitHub = { isConnected: async () => true };
const carried: GitCall[] = [];
const gitHub = {
  call: async (_workspace: unknown, _repository: unknown, call: GitCall) => {
    carried.push(call);
    return { status: 200, headers: {}, body: null };
  },
};

beforeAll(async () => {
  app = await openApp((module) =>
    module
      .overrideProvider(WORKING_COPY_ARCHIVE_STORE)
      .useValue(archiveStore)
      .overrideProvider(ATTACHMENT_STORE)
      .useValue(attachmentStore)
      .overrideProvider(WORKSPACE_CONNECTIONS)
      .useValue(connectedToGitHub)
      .overrideProvider(REPOSITORY_GIT)
      .useValue(gitHub),
  );
  db = app.get(DRIZZLE);
  team = await createTeam(
    db,
    app.get(DrizzleTaskRepository),
    `replay-${randomUUID().slice(0, 8)}`,
  );

  await db.insert(schema.line).values({
    id: DELIVERY,
    workspaceId: team.workspaceId.value,
    teamId: team.teamId.value,
    key: 'delivery',
    name: 'Delivery',
  });
  await db.insert(schema.lineRepository).values({
    lineId: DELIVERY,
    repository: Repository.of('acme/api').value,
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

  memoryId = randomUUID();
  const stored = firstOf(
    await db
      .insert(schema.memory)
      .values({
        id: memoryId,
        handle: sql`nextval('memory_handle_seq')`,
        workspaceId: team.workspaceId.value,
        kind: 'rationale',
        body: 'Queues drain oldest first.',
        teamId: team.teamId.value,
        paths: [],
        source: 'person',
        approvedById: team.owner.value,
        approvedAt: new Date(),
      })
      .returning({ handle: schema.memory.handle }),
  );
  memoryHandle = stored?.handle ?? 0;

  await http()
    .post(`/api/v1/resources/workspaces/${team.workspaceId.value}/runner-pools`)
    .set(TEST_USER_HEADER, team.owner.value)
    .set('Idempotency-Key', randomUUID())
    .send({ key: 'hosts', labels: ['linux'], token: POOL_TOKEN })
    .expect(201);
}, 60_000);

afterAll(async () => {
  await deleteRunnersOf(db, team.workspaceId.value);
  await app.close();
});

describe('a replay claimed by a runner', () => {
  it('receives the candidate’s spec, starting at the original’s archive and commits on the task’s branch, with no tools, secrets or starting-point report', async () => {
    const { original, replayId, run } = await aClaimedReplay();
    const spec = run.spec;

    expect(run.attempt).toBe(1);
    expect(spec.replay).toEqual({
      archive: original.archiveId,
      // Served at the commit the original saw its base branch at, whatever either clock says (R11-P3-12).
      checkouts: [
        {
          path: 'api',
          commit: COMMIT,
          repository: 'acme/api',
          base: BASE_COMMIT,
        },
      ],
      movesOnAfter: ['ship'],
      asOf: original.startedAt.toISOString(),
    });
    expect(spec.checkouts).toEqual([
      {
        remote: 'spotlight:repository',
        path: 'api',
        branch: `feat/test-${original.taskId}`,
        ref: COMMIT,
      },
    ]);
    expect(spec.resume).toEqual({
      key: `replays/replay-${replayId}`,
      restoreOnly: true,
    });
    expect(spec.briefing).toContain(
      'Replay this, and say what you would change.',
    );
    expect(spec.briefing).toContain('## Drain the queue');
    expect(spec.briefing).toContain('Queues drain oldest first.');
    expect(spec.manifest).toBeUndefined();
    expect(spec.injectedSecrets).toBeUndefined();
    expect(spec.startingPoint).toBeUndefined();
    expect(spec.diffs).toBe(true);

    const row = await runRow(replayId);
    expect(row).toMatchObject({
      requesterOwner: 'replays',
      requesterKind: 'replay',
      requesterId: replayId,
      teamId: team.teamId.value,
    });
    expect(await dispatchRow(replayId)).toMatchObject({
      kind: 'trial',
      basedOnRunId: original.runId,
      taskId: original.taskId,
    });
    expect((await dispatchRow(replayId))?.stationFingerprint).not.toBeNull();
    expect(row?.priority).toBe(-1);
  });

  it('reads the files its original was briefed with, and none added since', async () => {
    const { original, replayId, token } = await aClaimedReplay();

    await runner(token)
      .get(`/api/runs/${replayId}/attachments/${original.briefedFile}`)
      .expect(200);
    await runner(token)
      .get(`/api/runs/${replayId}/attachments/${original.laterFile}`)
      .expect(404);
  });

  it('restores exactly the archive its original started from', async () => {
    const { original, replayId, token } = await aClaimedReplay();

    const archive = (await runner(token)
      .get(`/api/runs/${replayId}/working-copy-archive`)
      .expect(200)) as Answer<{ readonly id: string }>;

    expect(archive.body.id).toBe(original.archiveId);
  });

  it('archives no working copy of its own, and says nothing of where it started', async () => {
    const { replayId, token } = await aClaimedReplay();

    await runner(token)
      .post(`/api/runs/${replayId}/working-copy-archive`, {
        size: 10,
        sha256: 'b'.repeat(64),
      })
      .expect(409);
    await runner(token)
      .post(`/api/runs/${replayId}/starting-point`, {
        attempt: 1,
        archiveId: null,
        checkouts: [{ path: 'api', commit: COMMIT }],
      })
      .expect(409);
  });

  it('may fetch, but never push', async () => {
    const { replayId, token } = await aClaimedReplay();
    carried.length = 0;

    await runner(token)
      .post(`/api/git/${replayId}/api/git-receive-pack`)
      .expect(409);
    await runner(token)
      .get(`/api/git/${replayId}/api/info/refs?service=git-receive-pack`)
      .expect(409);
    await runner(token)
      .get(`/api/git/${replayId}/api/info/refs?service=git-upload-pack`)
      .expect(200);
    expect(carried.map((each) => each.search)).toEqual([
      '?service=git-upload-pack',
    ]);
  });

  it('uses no tool, replies to no review comment, acknowledges no message, reads no trace, and remembers nothing', async () => {
    const { original, replayId, token } = await aClaimedReplay();

    await runner(token)
      .post(`/api/runs/${replayId}/tools/linear.comment`, { body: 'hi' })
      .expect(403);
    await runner(token)
      .post(`/api/runs/${replayId}/review-comment-replies`, {
        handle: 'R-1',
        body: 'Fixed.',
        resolve: true,
      })
      .expect(409);
    await runner(token)
      .post(`/api/runs/${replayId}/messages/ack`, { upTo: 0 })
      .expect(409);
    await runner(token)
      .post(`/api/runs/${replayId}/memories`, {
        kind: 'rationale',
        body: 'Queues drain newest first.',
      })
      .expect(409);
    await runner(token)
      .get(`/api/runs/${replayId}/trace/${original.taskId}`)
      .expect(409);
    expect(
      (await runner(token).get(`/api/runs/${replayId}/messages`).expect(200))
        .body,
    ).toEqual([]);
  });

  it('reads the station’s history only as it was when its original started', async () => {
    const minute = 60_000;
    const before = await anEndedStationRun(
      new Date(Date.now() - 2 * minute),
      new Date(Date.now() - minute),
    );
    const { replayId, token } = await aClaimedReplay();
    const after = await anEndedStationRun(new Date(), new Date());

    const history = bodyOf<{ runs: { runId: string }[] }>(
      await runner(token)
        .get(`/api/runs/${replayId}/history?station=build&last=50`)
        .expect(200),
    );
    const listed = history.runs.map((each) => each.runId);

    expect(listed).toContain(before);
    expect(listed).not.toContain(after);
  });

  it('recalls what the team remembers without counting it as used', async () => {
    const { replayId, token } = await aClaimedReplay();

    await runner(token)
      .post(`/api/runs/${replayId}/memories/M-${memoryHandle}/recall`)
      .expect(200);

    expect(
      await db
        .select()
        .from(schema.memoryUse)
        .where(eq(schema.memoryUse.runId, replayId)),
    ).toEqual([]);
  });
});

describe('a replay cancelled while it is ordered', () => {
  it('never runs when the cancel comes between its claim and its enqueue', async () => {
    const original = await anOriginal();
    const run = RunId.of(randomUUID());
    const runs = app.get<ReplaysRunsPort>(REPLAYS_RUNS);
    const cancellingFirst: ReplaysRunsPort = overriding(runs, {
      enqueueTrial: async (trial: ReplayTrialRun) => {
        await dispatchOver(runs).cancel(run, ownerOf(), false);
        return runs.enqueueTrial(trial);
      },
    });
    const racing = dispatchOver(cancellingFirst);

    expect(await racing.dispatch(await replayOrderOf(original, run))).toEqual({
      queued: false,
      unreplayableReason: 'cancelled',
    });
    expect(await runRow(run.value)).toMatchObject({
      state: 'cancelled',
      startedAt: null,
      claimedBy: null,
    });
  });
});

describe('a replay deleted while its run is dispatched', () => {
  const decisionRow = async (runId: string) => {
    const row = firstOf(
      await db
        .select()
        .from(schema.replayRunDecision)
        .where(eq(schema.replayRunDecision.runId, runId)),
    );

    return row;
  };

  const stoppingRuns = (owner: ReplayRunOwner, run: RunId) =>
    app
      .get(CancelReplayRuns)
      .stopped(
        new ReplayDeleted(owner.replayId, owner.workspaceId, owner.teamId, [
          run,
        ]),
      );

  const deletingDecisions = (owner: ReplayRunOwner) =>
    app.get(DeleteReplayRunDecisions).ofReplay(owner.replayId);

  const deletions: Record<
    string,
    (owner: ReplayRunOwner, run: RunId) => Promise<void>
  > = {
    'stopping its runs, then deleting its decisions': async (owner, run) => {
      await stoppingRuns(owner, run);
      await deletingDecisions(owner);
    },
    'deleting its decisions, then stopping its runs': async (owner, run) => {
      await deletingDecisions(owner);
      await stoppingRuns(owner, run);
    },
  };

  const moments = [
    'between its claim and its enqueue',
    'between its enqueue and the re-check',
  ] as const;

  for (const moment of moments) {
    for (const [deletion, deleting] of Object.entries(deletions)) {
      it(`leaves no run queued and no decision, and throws nothing, when ${deletion} comes ${moment}`, async () => {
        const original = await anOriginal();
        const run = RunId.of(randomUUID());
        const order = await replayOrderOf(original, run);
        const runs = app.get<ReplaysRunsPort>(REPLAYS_RUNS);
        let deleted = false;
        const deletedReplay = async () => {
          deleted = true;
          await deleting(order.owner, run);
        };
        const racing: ReplaysRunsPort = overriding(runs, {
          enqueueTrial: async (trial: ReplayTrialRun) => {
            if (moment === 'between its claim and its enqueue') {
              await deletedReplay();
              return runs.enqueueTrial(trial);
            }

            const enqueued = await runs.enqueueTrial(trial);
            await deletedReplay();
            return enqueued;
          },
        });
        const replaysUntilDeleted = partial<Pick<ReplayRepository, 'find'>>({
          find: async () => (deleted ? null : partial<Replay>({})),
        });

        expect(
          await dispatchOver(racing, { replays: replaysUntilDeleted }).dispatch(
            order,
          ),
        ).toEqual({ queued: false, unreplayableReason: 'cancelled' });
        expect(await runRow(run.value)).toMatchObject({
          state: 'cancelled',
          startedAt: null,
          claimedBy: null,
        });
        expect(await decisionRow(run.value)).toBeUndefined();
      });
    }
  }

  it('withdraws the trial it orders once its replay’s decisions are deleted', async () => {
    const original = await anOriginal();
    const run = RunId.of(randomUUID());
    const order = await replayOrderOf(original, run);
    const trials = app.get<StationTrialsPort>(STATION_TRIALS);
    const deletingFirst: StationTrialsPort = overriding(trials, {
      order: async (request: Parameters<StationTrialsPort['order']>[0]) => {
        await deletingDecisions(order.owner);
        return trials.order(request);
      },
    });

    expect(
      await dispatchOver(app.get<ReplaysRunsPort>(REPLAYS_RUNS), {
        trials: deletingFirst,
      }).dispatch(order),
    ).toEqual({ queued: false, unreplayableReason: 'cancelled' });
    expect(await runRow(run.value)).toBeUndefined();
    expect(await decisionRow(run.value)).toBeUndefined();
    expect((await dispatchRow(run.value))?.refused).toBe('withdrawn');
  });

  it('purges a decision a stopped process left for a deleted replay, and keeps recent ones and those of kept replays (R7-04)', async () => {
    const hour = 60 * 60_000;
    const decisions = app.get(DrizzleReplayRunDecisionRepository);
    const kept = randomUUID();
    await app.get(DrizzleReplayRepository).add(aReplay({ id: kept }));
    const decided = async (replayId: string, decidedAt: Date) => {
      const run = RunId.of(randomUUID());
      await decisions.add(
        ReplayRunDecision.decidedToQueue(run, {
          ...ownerOf(),
          replayId: ReplayId.of(replayId),
        }),
      );
      await db
        .update(schema.replayRunDecision)
        .set({ decidedAt })
        .where(eq(schema.replayRunDecision.runId, run.value));
      return run.value;
    };
    const longAgo = new Date(Date.now() - 2 * hour);
    const orphaned = await decided(randomUUID(), longAgo);
    const recent = await decided(randomUUID(), new Date());
    const ofKeptReplay = await decided(kept, longAgo);

    await app
      .get(DeleteReplayRunDecisions)
      .ofDeletedReplays(new Date(Date.now() - hour));

    expect(await decisionRow(orphaned)).toBeUndefined();
    expect(await decisionRow(recent)).toBeDefined();
    expect(await decisionRow(ofKeptReplay)).toBeDefined();
  });

  it('queues nothing and keeps no decision when the stored replay is gone before the dispatch', async () => {
    const original = await anOriginal();
    const run = RunId.of(randomUUID());

    expect(
      await app
        .get(ReplayRunDispatch)
        .dispatch(await replayOrderOf(original, run)),
    ).toEqual({ queued: false, unreplayableReason: 'cancelled' });
    expect(await runRow(run.value)).toBeUndefined();
    expect(await decisionRow(run.value)).toBeUndefined();
  });
});

describe('an order under a run id Runs already knows', () => {
  it('is taken once, taken again when repeated, and refused as a conflict when it differs', async () => {
    const runs = app.get<RunsPort>(RUNS);
    const runId = randomUUID();
    const order: RunOrderContract = {
      runId,
      workspaceId: team.workspaceId.value,
      harness: 'claude-code',
      priority: -1,
      placement: {
        labelGroups: [],
        image: null,
        workingCopies: { kind: 'spotlight' },
        storeFollows: null,
      },
      spec: {
        command: { executable: 'claude-agent-acp', args: [] },
        briefing: 'Replay this.',
        handover: { options: ['ship', 'review'], noteLimit: 0 },
        resume: {},
      },
      requester: {
        owner: 'replays',
        kind: 'replay',
        id: runId,
        token: null,
        team: team.teamId.value,
      },
      policy: {
        holdsTurn: false,
        gated: false,
        actsBeyondItself: false,
        asks: 'recorded',
        listed: false,
        exclusive: false,
        waitsOutUsageLimits: false,
      },
      workingCopy: null,
      restore: null,
      extensions: {},
      tags: {},
      line: null,
      refusal: null,
    };

    expect(await runs.enqueue(order)).toEqual({ outcome: 'enqueued' });
    expect(await runs.enqueue(order)).toEqual({ outcome: 'enqueued' });
    await expect(
      runs.enqueue({ ...order, priority: 5 }),
    ).rejects.toBeInstanceOf(RunOrderConflictError);
    expect((await runRow(runId))?.priority).toBe(-1);

    await runs.cancel(RunId.of(runId), 'The test ended.');
  });
});

describe('a replay ending', () => {
  it('records its handover as its own result, and leaves the original task as it was', async () => {
    const { original, replayId, token } = await aClaimedReplay();
    const before = await taskRow(original.taskId);
    const notesBefore = await notesOf(original.taskId);

    await runner(token)
      .post(`/api/runs/${replayId}/completion`, finishing('ship'))
      .expect(204);

    await untilDelivered(replayId);

    const after = await taskRow(original.taskId);
    expect(after?.stationId).toBe(before?.stationId);
    expect(after?.rank).toBe(before?.rank);
    expect(after?.version).toBe(before?.version);
    expect(after?.currentRunId).toBeNull();
    expect(after?.sessionId).toBeNull();
    expect(await notesOf(original.taskId)).toEqual(notesBefore);
    expect(await inboxHas(original.taskId)).toBe(false);

    const row = await runRow(replayId);
    expect(row?.state).toBe('completed');
    expect(row?.askedAPerson).toBe(false);

    const ended = firstOf(await published('runs.run-ended.v1', replayId));
    expect(ended?.payload).toMatchObject({
      requester: { owner: 'replays', kind: 'replay', id: replayId },
      endedBy: 'turn',
      outcome: 'completed',
      askedAPerson: false,
      handsOver: true,
      report: { next: 'ship', note: 'Done here.' },
    });
  });

  it('ends at once when it asks a person, saying so, and putting nothing in the inbox', async () => {
    const { original, replayId, token } = await aClaimedReplay();

    expect(
      (
        await runner(token)
          .post(`/api/runs/${replayId}/permissions`, {
            sessionId: 'session_1',
            kind: 'execute',
            title: 'rm -rf node_modules',
            input: { command: 'rm -rf node_modules' },
          })
          .expect(200)
      ).body,
    ).toEqual({ decision: 'pending' });
    await runner(token)
      .post(`/api/runs/${replayId}/completion`, finishing('review'))
      .expect(204);

    await untilDelivered(replayId);

    expect((await runRow(replayId))?.state).toBe('completed');
    expect((await runRow(replayId))?.askedAPerson).toBe(true);
    expect(await inboxHas(original.taskId)).toBe(false);
    expect(await notesOf(original.taskId)).toEqual([]);

    const ended = firstOf(await published('runs.run-ended.v1', replayId));
    expect(ended?.payload).toMatchObject({
      askedAPerson: true,
      report: { next: 'review' },
    });
  });

  it('wakes none of what a task run’s end wakes', async () => {
    const { original, replayId, token } = await aClaimedReplay();

    await runner(token)
      .post(`/api/runs/${replayId}/completion`, finishing('ship'))
      .expect(204);
    await untilDelivered(replayId);

    for (const kind of [
      'work.dispatch-ended.v1',
      'work.dispatch-briefed.v1',
      'work.task-run-assigned.v1',
    ]) {
      expect(await published(kind, replayId)).toEqual([]);
    }
    expect(
      await db
        .select()
        .from(schema.runRecord)
        .where(eq(schema.runRecord.runId, replayId)),
    ).toEqual([]);
    expect(
      await db
        .select()
        .from(schema.memoryProposalSet)
        .where(eq(schema.memoryProposalSet.taskId, original.taskId)),
    ).toEqual([]);
    expect(
      await db
        .select()
        .from(schema.runUsage)
        .where(eq(schema.runUsage.runId, replayId)),
    ).toHaveLength(1);
  });
});
