import { randomUUID } from 'node:crypto';

import { WORKSPACE_CONNECTIONS } from '@github/application/ports/workspace-connections.port';
import type { INestApplication } from '@nestjs/common';
import { fieldOf } from '@platform/json/field-of';
import type { DrizzleDatabase } from '@platform/persistence/drizzle/drizzle.client';
import { DRIZZLE } from '@platform/persistence/drizzle/drizzle.constants';
import {
  WORKING_COPY_ARCHIVE_STORE,
  type WorkingCopyArchiveStorePort,
} from '@runs/application/ports/working-copy-archive-store.port';
import { RunClaims } from '@runs/application/services/run-claims.service';
import { RunVersionConflictError } from '@runs/domain/exceptions/run-version-conflict.error';
import { DrizzleRunRepository } from '@runs/infrastructure/persistence/drizzle/repositories/run.repository';
import { RUN_RESUMED } from '@shared-kernel/application/integration-events/run-resumed.integration-event';
import { TASK_TURN_AWAITED } from '@shared-kernel/application/integration-events/task-turn-awaited.integration-event';
import { firstOf } from '@shared-kernel/domain/item-at';
import { HarnessId } from '@shared-kernel/domain/value-objects/harness-id.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { RunnerId } from '@shared-kernel/domain/value-objects/runner-id.vo';
import { RunnerOffer } from '@shared-kernel/domain/value-objects/runner-offer.vo';
import {
  STATION_RUN_READER,
  type StationRunReaderPort,
} from '@work/application/ports/station-run-reader.port';
import {
  TASK_VIEWS,
  type TaskViewsPort,
} from '@work/application/ports/task-views.port';
import { TakeTurn } from '@work/application/services/take-turn.service';
import { DrizzleTaskRepository } from '@work/infrastructure/persistence/drizzle/repositories/task.repository';
import { and, eq, isNotNull, ne } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { type Answer, openApp, served, TEST_USER_HEADER } from './support/app';
import { bodyOf } from './support/body';
import { insertRuns } from './support/ended-runs';
import { eventually } from './support/eventually';
import { deleteRunnersOf } from './support/runners';
import { aDispatch, requestedByTask } from './support/runs';
import * as schema from './support/schema';
import { insertStations } from './support/stations';
import { createTeam } from './support/team';

interface PendingMessage {
  readonly position: number;
  readonly body: string;
}

interface InboxItem {
  readonly kind: string;
  readonly id: string;
  readonly taskId: string;
  readonly conversationId: string | null;
  readonly progress: string | null;
  readonly runId: string | null;
  readonly currentStation: { readonly latestRunId: string | null };
}

const HOST = `host-paused-${randomUUID().slice(0, 8)}`;
const IMAGE = 'ghcr.io/acme/runner:main';
const POOL_TOKEN = `${'p'.repeat(8)}${randomUUID().replaceAll('-', '')}`;
const DELIVERY = randomUUID();
const BACKLOG = randomUUID();
const BUILD = randomUUID();
const SHIP = randomUUID();
const DEPLOY = randomUUID();
const REVIEW = randomUUID();
const SHA256 = 'a'.repeat(64);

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

const heartbeat = async () => {
  await http()
    .put(`/api/hosts/${HOST}`)
    .set('Authorization', `Bearer ${POOL_TOKEN}`)
    .send({
      bootId: 'boot_1',
      name: 'build-box',
      release: '0.1.0',
      containerRuntime: 'docker',
      capacity: 4,
      running: [],
      images: [
        {
          image: IMAGE,
          isDefault: true,
          harnesses: [
            { id: 'dev', models: [] },
            { id: 'claude-code', models: [] },
          ],
        },
      ],
    })
    .expect(200);
};

const lostEarlierSandboxes = async () => {
  await db
    .update(schema.sandbox)
    .set({ state: 'gone', goneAt: new Date() })
    .where(ne(schema.sandbox.state, 'gone'));
};

const claimed = async (runId: string): Promise<string> => {
  await lostEarlierSandboxes();
  await heartbeat();

  const assignment = bodyOf<{ token: string; work: { run: { id: string } } }>(
    await http()
      .post('/api/hosts/claim')
      .set('Authorization', `Bearer ${POOL_TOKEN}`)
      .send({ host: HOST, image: IMAGE })
      .expect(200),
  );

  expect(assignment.work.run.id).toBe(runId);

  return assignment.token;
};

const started = (token: string, runId: string) =>
  runner(token)
    .post(`/api/runs/${runId}/image`, {
      image: `ghcr.io/acme/runner@sha256:${'a'.repeat(64)}`,
    })
    .expect(204);

const aTaskWithLeasedRun = async (
  at = BUILD,
): Promise<{ taskId: string; runId: string }> => {
  const taskId = randomUUID();
  const runId = randomUUID();

  await db.insert(schema.task).values({
    id: taskId,
    branch: `feat/test-${taskId}`,
    openedFrom: 'person',
    workspaceId: team.workspaceId.value,
    stationId: at,
    title: 'Drain the queue',
    originStationId: at,
    createdById: team.owner.value,
    assigneeId: team.owner.value,
    currentRunId: runId,
  });
  await insertRuns(db, {
    ...requestedByTask(taskId, { revision: 0 }),
    id: runId,
    workspaceId: team.workspaceId.value,
    harness: 'dev',
    state: 'queued',
    placement: [['linux']],
    spec: {
      command: { executable: 'sh', args: [] },
      briefing: 'Drain the queue.',
      handover: { options: ['review', 'ship', 'done'], noteLimit: 0 },
      resume: {},
    },
  });
  await db.insert(schema.dispatch).values(
    aDispatch({
      runId,
      workspaceId: team.workspaceId.value,
      teamId: team.teamId.value,
      taskId,
      stationId: at,
    }),
  );

  return { taskId, runId };
};

const askingForReview = {
  exitCode: 0,
  outcome: 'ended',
  handover: { next: 'review', note: 'Which queue should I drain?' },
  sessionId: 'session_1',
};

const runRow = async (runId: string) => {
  const row = firstOf(
    await db.select().from(schema.run).where(eq(schema.run.id, runId)),
  );

  return row;
};

const taskRow = async (taskId: string) => {
  const row = firstOf(
    await db.select().from(schema.task).where(eq(schema.task.id, taskId)),
  );

  return row;
};

const inboxItemOf = (taskId: string): Promise<InboxItem> =>
  eventually(async () =>
    bodyOf<{ readonly items: InboxItem[] }>(
      await http()
        .get(`/api/workspaces/${team.slug}/inbox`)
        .set(TEST_USER_HEADER, team.owner.value)
        .expect(200),
    ).items.find((each) => each.kind === 'task' && each.taskId === taskId),
  );

const runIn = (runId: string, state: string) =>
  eventually(async () => {
    const row = await runRow(runId);

    return row?.state === state ? row : null;
  });

interface AwaitedTurn {
  readonly runId: string;
  readonly taskId: string;
  readonly attempt: number;
  readonly handsOver: boolean;
}

const isAwaitedTurn = (value: unknown): value is AwaitedTurn =>
  typeof fieldOf(value, 'runId') === 'string' &&
  typeof fieldOf(value, 'taskId') === 'string' &&
  typeof fieldOf(value, 'attempt') === 'number' &&
  typeof fieldOf(value, 'handsOver') === 'boolean';

const awaitedTurnsOf = (runId: string, count = 1): Promise<AwaitedTurn[]> =>
  eventually(async () => {
    const turns = (
      await db
        .select({ payload: schema.eventOutbox.payload })
        .from(schema.eventOutbox)
        .where(eq(schema.eventOutbox.kind, TASK_TURN_AWAITED))
    )
      .map((each) => each.payload)
      .filter(isAwaitedTurn)
      .filter((each) => each.runId === runId)
      .map(({ runId: run, taskId, attempt, handsOver }) => ({
        runId: run,
        taskId,
        attempt,
        handsOver,
      }))
      .sort((a, b) => a.attempt - b.attempt);

    return turns.length >= count ? turns : null;
  });

const deliveredTo = (
  runId: string,
  kind: string = TASK_TURN_AWAITED,
  count = 1,
): Promise<string[]> =>
  eventually(async () => {
    const delivered = (
      await db
        .select({
          subscriber: schema.eventDelivery.subscriber,
          payload: schema.eventOutbox.payload,
        })
        .from(schema.eventDelivery)
        .innerJoin(
          schema.eventOutbox,
          eq(schema.eventOutbox.id, schema.eventDelivery.eventId),
        )
        .where(
          and(
            eq(schema.eventOutbox.kind, kind),
            isNotNull(schema.eventDelivery.deliveredAt),
          ),
        )
    )
      .filter((each) => fieldOf(each.payload, 'runId') === runId)
      .map((each) => each.subscriber);

    return delivered.length >= count ? delivered : null;
  });

const answered = async (taskId: string, body: string) => {
  const item = await inboxItemOf(taskId);

  await http()
    .post(`/api/workspaces/${team.slug}/inbox/${item.conversationId}/answer`)
    .set(TEST_USER_HEADER, team.owner.value)
    .send({ body })
    .expect(204);
};

const journalled = (token: string, runId: string, message: string) =>
  runner(token)
    .post(`/api/runs/${runId}/events`, {
      events: [
        {
          seq: 1,
          type: 'step.ended',
          at: new Date().toISOString(),
          message: 'archive',
          data: Buffer.from(JSON.stringify({ output: message })).toString(
            'base64',
          ),
        },
      ],
    })
    .expect(204);

// The line's runs check out a repository, which needs a workspace connected to GitHub.
const connectedToGitHub = { isConnected: async () => true };

beforeAll(async () => {
  app = await openApp((module) =>
    module
      .overrideProvider(WORKING_COPY_ARCHIVE_STORE)
      .useValue(archiveStore)
      .overrideProvider(WORKSPACE_CONNECTIONS)
      .useValue(connectedToGitHub),
  );
  db = app.get(DRIZZLE);
  team = await createTeam(
    db,
    app.get(DrizzleTaskRepository),
    `paused-${randomUUID().slice(0, 8)}`,
  );

  await db.insert(schema.line).values({
    id: DELIVERY,
    workspaceId: team.workspaceId.value,
    teamId: team.teamId.value,
    key: 'delivery',
    name: 'Delivery',
  });
  await db
    .insert(schema.lineRepository)
    .values({ lineId: DELIVERY, repository: 'acme/widgets' });
  await insertStations(db, [
    {
      id: BACKLOG,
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
      harness: 'dev',
    },
    {
      id: SHIP,
      workspaceId: team.workspaceId.value,
      lineId: DELIVERY,
      key: 'ship',
      name: 'Ship',
      position: 2,
      kind: 'work',
      harness: 'dev',
    },
    {
      id: DEPLOY,
      workspaceId: team.workspaceId.value,
      lineId: DELIVERY,
      key: 'deploy',
      name: 'Deploy',
      position: 3,
      kind: 'work',
      harness: 'claude-code',
      finishes: true,
    },
    {
      id: REVIEW,
      workspaceId: team.workspaceId.value,
      lineId: DELIVERY,
      key: 'code-review',
      name: 'Code Review',
      position: 4,
      kind: 'work',
      harness: 'dev',
      finishes: true,
    },
    {
      id: randomUUID(),
      workspaceId: team.workspaceId.value,
      lineId: DELIVERY,
      key: 'completed',
      name: 'Completed',
      position: 5,
      kind: 'completed',
    },
  ]);
  await db
    .insert(schema.stationTool)
    .values({ stationId: REVIEW, tool: 'pull-request', position: 0 });
  await db.insert(schema.stationRoute).values({
    stationId: BUILD,
    toStationId: SHIP,
  });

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

describe('a run that asks a person', () => {
  it('is suspended at once when its runner reports the turn asked for review, keeping the task with the person', async () => {
    const { taskId, runId } = await aTaskWithLeasedRun();
    const token = await claimed(runId);

    await runner(token)
      .post(`/api/runs/${runId}/completion`, askingForReview)
      .expect(204);

    const suspended = await runRow(runId);
    expect(suspended?.state).toBe('suspended');
    expect(suspended?.claimedBy).toBeNull();
    expect(suspended?.suspendedAttempts).toEqual([1]);
    await runner(token)
      .get(`/api/runs/${runId}/messages`)
      .expect((response) =>
        expect(response.status).toBeGreaterThanOrEqual(400),
      );
    await runner(token)
      .post(`/api/runs/${runId}/lease`)
      .expect((response) =>
        expect(response.status).toBeGreaterThanOrEqual(400),
      );

    const item = await inboxItemOf(taskId);
    expect((await taskRow(taskId))?.currentRunId).toBe(runId);
    expect((await taskRow(taskId))?.sessionId).toBe('session_1');
    expect(item.progress).toBeNull();
    expect(item.runId).toBe(runId);
  });

  it('requeues the same run as a new attempt once answered, to resume its session from its working copy', async () => {
    const { taskId, runId } = await aTaskWithLeasedRun();
    const first = await claimed(runId);

    await journalled(first, runId, 'before the question');
    const granted = bodyOf<{ id: string }>(
      await runner(first)
        .post(`/api/runs/${runId}/working-copy-archive`, {
          size: 2_048,
          sha256: SHA256,
        })
        .expect(201),
    );
    await runner(first)
      .post(`/api/runs/${runId}/working-copy-archive/${granted.id}/complete`)
      .expect(204);
    await runner(first)
      .post(`/api/runs/${runId}/completion`, askingForReview)
      .expect(204);

    await answered(taskId, 'The default one.');

    const requeued = await runIn(runId, 'queued');
    expect(requeued.attempt).toBe(2);
    expect(requeued.spec).toMatchObject({
      resume: { sessionId: 'session_1', resumeSession: true },
    });
    expect(requeued.workingCopyKey).toBe(`work/task-${taskId}`);
    expect((await taskRow(taskId))?.currentRunId).toBe(runId);
    expect(await inboxItemOf(taskId)).toMatchObject({
      progress: 'queued',
      currentStation: { latestRunId: runId },
    });

    const second = await claimed(runId);
    expect(second).not.toBe(first);

    const restored = await runner(second)
      .get(`/api/runs/${runId}/working-copy-archive`)
      .expect(200);
    expect(restored.body).toMatchObject({ id: granted.id, sha256: SHA256 });

    const pending = bodyOf<PendingMessage[]>(
      await runner(second).get(`/api/runs/${runId}/messages`).expect(200),
    );
    expect(pending.map((each) => each.body)).toEqual(['The default one.']);

    await journalled(second, runId, 'after the answer');
    const journal = bodyOf<{ runId: string; attempt: number }[]>(
      await http()
        .get(
          `/api/workspaces/${team.slug}/inbox/tasks/${taskId}/journal/${runId}`,
        )
        .set(TEST_USER_HEADER, team.owner.value)
        .expect(200),
    );
    expect(
      journal
        .filter((each) => each.runId === runId)
        .map((each) => each.attempt)
        .sort((a, b) => a - b),
    ).toEqual([1, 2]);

    await runner(second)
      .post(`/api/runs/${runId}/completion`, {
        exitCode: 0,
        outcome: 'ended',
        handover: { next: 'ship', note: 'Drained.' },
      })
      .expect(204);
    await runIn(runId, 'completed');

    const runs = bodyOf<{ id: string }[]>(
      await http()
        .get(`/api/teams/${team.teamId.value}/tasks/${taskId}/runs`)
        .set(TEST_USER_HEADER, team.owner.value)
        .expect(200),
    );
    expect(runs.filter((each) => each.id === runId)).toHaveLength(1);
  });

  it('ends a suspended run as its turn ended when a person parks its task back in the backlog', async () => {
    const { taskId, runId } = await aTaskWithLeasedRun();
    const token = await claimed(runId);
    await runner(token)
      .post(`/api/runs/${runId}/completion`, askingForReview)
      .expect(204);
    await inboxItemOf(taskId);

    await http()
      .post(
        `/api/teams/${team.teamId.value}/lines/${DELIVERY}/tasks/${taskId}/move`,
      )
      .set(TEST_USER_HEADER, team.owner.value)
      .send({ stationId: BACKLOG, revision: 0 })
      .expect((response) => expect(response.status).toBeLessThan(300));

    const ended = await runIn(runId, 'completed');
    expect(ended.stopped).toBe(false);
    expect(ended.exitCode).toBe(0);
    expect((await taskRow(taskId))?.currentRunId).not.toBe(runId);
  });

  it('tells the other contexts of each kept turn, with its attempt, while the run waits, and of each resume', async () => {
    const { taskId, runId } = await aTaskWithLeasedRun();
    const first = await claimed(runId);
    await started(first, runId);
    await runner(first)
      .post(`/api/runs/${runId}/completion`, askingForReview)
      .expect(204);

    expect(await awaitedTurnsOf(runId)).toEqual([
      { runId, taskId, attempt: 1, handsOver: true },
    ]);
    expect((await deliveredTo(runId, TASK_TURN_AWAITED, 3)).sort()).toEqual([
      'change-review.draft-settled-stacks-on-turn-awaited',
      'change-review.signal-review-awaited',
      'maintenance.free-slot-of-task-put-to-a-person',
    ]);

    await answered(taskId, 'The default one.');
    await runIn(runId, 'queued');
    expect(await deliveredTo(runId, RUN_RESUMED, 1)).toEqual([
      'change-review.signal-review-resumed',
    ]);
    const second = await claimed(runId);
    await started(second, runId);
    const resumed = await runRow(runId);
    const unfinished = await app
      .get<StationRunReaderPort>(STATION_RUN_READER)
      .unfinishedOfTeam(team.teamId);
    expect(resumed?.firstStartedAt).toBeInstanceOf(Date);
    expect(resumed?.startedAt).not.toEqual(resumed?.firstStartedAt);
    expect(unfinished.find((each) => each.runId === runId)?.startedAt).toEqual(
      resumed?.firstStartedAt,
    );
    const pending = bodyOf<PendingMessage[]>(
      await runner(second).get(`/api/runs/${runId}/messages`).expect(200),
    );
    await runner(second)
      .post(`/api/runs/${runId}/messages/ack`, {
        upTo: Math.max(...pending.map((each) => each.position)),
      })
      .expect(204);
    await runner(second)
      .post(`/api/runs/${runId}/completion`, askingForReview)
      .expect(204);

    expect(
      (await awaitedTurnsOf(runId, 2)).map((each) => each.attempt),
    ).toEqual([1, 2]);
  });

  it('ends a parked run at the time it was suspended, leaving the person’s wait out of its time', async () => {
    const { taskId, runId } = await aTaskWithLeasedRun();
    const token = await claimed(runId);
    await runner(token)
      .post(`/api/runs/${runId}/completion`, askingForReview)
      .expect(204);
    const suspended = await runRow(runId);
    await inboxItemOf(taskId);
    await new Promise((resolve) => setTimeout(resolve, 1_500));

    await http()
      .post(
        `/api/teams/${team.teamId.value}/lines/${DELIVERY}/tasks/${taskId}/move`,
      )
      .set(TEST_USER_HEADER, team.owner.value)
      .send({ stationId: BACKLOG, revision: 0 })
      .expect((response) => expect(response.status).toBeLessThan(300));

    const ended = await runIn(runId, 'completed');
    expect(ended.endedAt).toEqual(suspended?.suspendedAt);
    expect(ended.firstStartedAt).toEqual(suspended?.startedAt);
    expect(ended.queuedMs + ended.runningMs).toBeLessThanOrEqual(
      (suspended?.suspendedAt?.getTime() ?? 0) -
        (suspended?.queuedAt.getTime() ?? 0),
    );
  });

  it('takes a message in the run chat as the answer, taking the same run up once', async () => {
    const { taskId, runId } = await aTaskWithLeasedRun();
    const token = await claimed(runId);
    await runner(token)
      .post(`/api/runs/${runId}/completion`, askingForReview)
      .expect(204);
    await inboxItemOf(taskId);

    await http()
      .post(`/api/teams/${team.teamId.value}/runs/${runId}/messages`)
      .set(TEST_USER_HEADER, team.owner.value)
      .send({ body: 'Drain the default one.' })
      .expect((response) => expect(response.status).toBeLessThan(300));

    const requeued = await runIn(runId, 'queued');
    expect(requeued.attempt).toBe(2);

    const next = await claimed(runId);
    const pending = bodyOf<PendingMessage[]>(
      await runner(next).get(`/api/runs/${runId}/messages`).expect(200),
    );
    expect(pending.map((each) => each.body)).toEqual([
      'Drain the default one.',
    ]);
  });

  it('takes a message to the task as the answer to the run it waits on, as the run chat does (R8-7)', async () => {
    const { taskId, runId } = await aTaskWithLeasedRun();
    const token = await claimed(runId);
    await runner(token)
      .post(`/api/runs/${runId}/completion`, askingForReview)
      .expect(204);
    await inboxItemOf(taskId);

    await http()
      .post(`/api/teams/${team.teamId.value}/tasks/${taskId}/messages`)
      .set(TEST_USER_HEADER, team.owner.value)
      .send({ body: 'Drain the default one.' })
      .expect(200);

    const requeued = await runIn(runId, 'queued');
    expect(requeued.attempt).toBe(2);

    const next = await claimed(runId);
    const pending = bodyOf<PendingMessage[]>(
      await runner(next).get(`/api/runs/${runId}/messages`).expect(200),
    );
    expect(pending.map((each) => each.body)).toEqual([
      'Drain the default one.',
    ]);
  });

  it('writes only one of an answer and a stop read from the same suspended run', async () => {
    const { runId } = await aTaskWithLeasedRun();
    const token = await claimed(runId);
    await runner(token)
      .post(`/api/runs/${runId}/completion`, askingForReview)
      .expect(204);
    await eventually(async () => (await runRow(runId))?.turn === 'kept');
    const runs = app.get(DrizzleRunRepository);
    const read = await runs.findById(RunId.of(runId));

    if (!read) {
      throw new Error('the suspended run could not be read');
    }

    await runs.save(read.requestStop(new Date()));

    await expect(
      runs.save(read.resumed(null, 'answered', [], new Date())),
    ).rejects.toBeInstanceOf(RunVersionConflictError);
    expect((await runRow(runId))?.state).toBe('completed');
  });
});

describe('the turn a run hands over, raced by people (R3, R4, R5)', () => {
  const taskNotes = async (taskId: string) =>
    db.select().from(schema.taskNote).where(eq(schema.taskNote.taskId, taskId));

  const stoppedAfterIn = async (taskId: string) =>
    (await taskNotes(taskId)).map((note) => note.stoppedAfter);

  it('ends the run, whichever comes first, when a person moves the task while its turn is decided (R3)', async () => {
    const { taskId, runId } = await aTaskWithLeasedRun();
    const token = await claimed(runId);

    await runner(token)
      .post(`/api/runs/${runId}/completion`, askingForReview)
      .expect(204);
    await http()
      .post(
        `/api/teams/${team.teamId.value}/lines/${DELIVERY}/tasks/${taskId}/move`,
      )
      .set(TEST_USER_HEADER, team.owner.value)
      .send({ stationId: BACKLOG, revision: 0 })
      .expect((response) => expect(response.status).toBeLessThan(300));

    const ended = await eventually(async () => {
      const row = await runRow(runId);
      return row?.endedAt ? row : null;
    });
    expect(ended.state).toBe('completed');
    expect(ended.turn).toBeNull();
    const task = await taskRow(taskId);
    expect(task?.stationId).toBe(BACKLOG);
    expect(task?.currentRunId).not.toBe(runId);
  });

  it('never leaves a run waiting with a stop request when a person stops it while its turn is decided (R4)', async () => {
    const { taskId, runId } = await aTaskWithLeasedRun();
    const token = await claimed(runId);

    await runner(token)
      .post(`/api/runs/${runId}/completion`, askingForReview)
      .expect(204);
    await http()
      .post(`/api/teams/${team.teamId.value}/runs/${runId}/stop`)
      .set(TEST_USER_HEADER, team.owner.value)
      .expect((response) => expect(response.status).toBeLessThan(300));

    const ended = await eventually(async () => {
      const row = await runRow(runId);
      return row?.endedAt ? row : null;
    });
    expect(ended.turn).toBeNull();
    expect(
      (await taskNotes(taskId)).some(
        (note) => note.body === 'Which queue should I drain?',
      ),
    ).toBe(true);
  });

  it('keeps the task where it is when a person stops the run before the task moved on', async () => {
    const { taskId, runId } = await aTaskWithLeasedRun();
    const token = await claimed(runId);

    await http()
      .post(`/api/teams/${team.teamId.value}/runs/${runId}/stop`)
      .set(TEST_USER_HEADER, team.owner.value)
      .expect(204);
    await runner(token)
      .post(`/api/runs/${runId}/completion`, {
        exitCode: 0,
        outcome: 'ended',
        handover: { next: 'ship', note: 'Built.' },
      })
      .expect(204);
    await runIn(runId, 'completed');

    expect(await taskRow(taskId)).toMatchObject({
      stationId: BUILD,
      currentRunId: null,
    });
    expect((await taskNotes(taskId)).map((note) => note.body)).toEqual([
      expect.stringContaining('A person stopped the run'),
    ]);
    expect(await stoppedAfterIn(taskId)).toEqual([0]);
  });

  it('leaves the question of a waiting run to people once a person stops the run', async () => {
    const { taskId, runId } = await aTaskWithLeasedRun();
    const token = await claimed(runId);

    await runner(token)
      .post(`/api/runs/${runId}/completion`, askingForReview)
      .expect(204);
    await runIn(runId, 'suspended');
    await inboxItemOf(taskId);

    expect(await stoppedAfterIn(taskId)).toEqual([null]);

    await http()
      .post(`/api/teams/${team.teamId.value}/runs/${runId}/stop`)
      .set(TEST_USER_HEADER, team.owner.value)
      .expect(204);
    await runIn(runId, 'completed');
    await eventually(
      async () => (await taskRow(taskId))?.currentRunId === null,
    );

    expect(await stoppedAfterIn(taskId)).toEqual([0]);
  });

  it('leaves a run that fails after a person stopped it to people', async () => {
    const { taskId, runId } = await aTaskWithLeasedRun();
    const token = await claimed(runId);

    await http()
      .post(`/api/teams/${team.teamId.value}/runs/${runId}/stop`)
      .set(TEST_USER_HEADER, team.owner.value)
      .expect(204);
    await runner(token)
      .post(`/api/runs/${runId}/completion`, {
        exitCode: 1,
        outcome: 'failed',
        message: 'The disk is full.',
      })
      .expect(204);
    await eventually(
      async () => (await taskRow(taskId))?.currentRunId === null,
    );

    expect(await stoppedAfterIn(taskId)).toEqual([0]);
  });

  it('asks the person once however often the turn is decided again (R5)', async () => {
    const { taskId, runId } = await aTaskWithLeasedRun();
    const token = await claimed(runId);

    await runner(token)
      .post(`/api/runs/${runId}/completion`, askingForReview)
      .expect(204);
    await eventually(async () => (await runRow(runId))?.turn === 'kept');
    await app.get(TakeTurn).take(RunId.of(runId), 1);
    await app.get(TakeTurn).take(RunId.of(runId), 1);

    expect(await taskNotes(taskId)).toHaveLength(1);
    expect((await runRow(runId))?.turn).toBe('kept');
  });

  it('shows hooks of the run that ended the station it ran at, after the turn moved the task on', async () => {
    const { taskId, runId } = await aTaskWithLeasedRun();
    const token = await claimed(runId);

    await runner(token)
      .post(`/api/runs/${runId}/completion`, {
        exitCode: 0,
        outcome: 'ended',
        handover: { next: 'ship', note: 'Built.' },
      })
      .expect(204);
    await eventually(async () => (await taskRow(taskId))?.stationId === SHIP);

    const view = await app.get<TaskViewsPort>(TASK_VIEWS).of(taskId, runId);

    expect(view?.stationKey).toBe('build');
    // The turn moves the task before it finishes the run, so wait for the run to complete too.
    await runIn(runId, 'completed');
  });
});

const sendMessage = (runId: string, body: string) =>
  http()
    .post(`/api/teams/${team.teamId.value}/runs/${runId}/messages`)
    .set(TEST_USER_HEADER, team.owner.value)
    .send({ body })
    .expect(204);

describe('a message in a run chat', () => {
  it('stops the run still working the task and puts the task on hold for the sender', async () => {
    const { taskId, runId } = await aTaskWithLeasedRun();
    await claimed(runId);

    await sendMessage(runId, 'Drain the default one first.');

    const hold = firstOf(
      await db
        .select()
        .from(schema.taskHold)
        .where(eq(schema.taskHold.taskId, taskId)),
    );
    expect(hold?.heldBy).toBe(team.owner.value);
    expect(hold?.endedAt).toBeNull();
    expect((await taskRow(taskId))?.currentRunId).not.toBe(runId);
    await eventually(async () =>
      (await runRow(runId))?.stopRequestedAt ? true : null,
    );
  });

  it('starts the station again for a task finished there, taking up its conversation', async () => {
    const { taskId, runId } = await aTaskWithLeasedRun(DEPLOY);
    const token = await claimed(runId);
    await runner(token)
      .post(`/api/runs/${runId}/completion`, {
        exitCode: 0,
        outcome: 'ended',
        handover: { next: 'done', note: 'Deployed.' },
        sessionId: 'session_1',
      })
      .expect(204);
    await eventually(async () =>
      (await taskRow(taskId))?.finishedAt ? true : null,
    );
    // The turn finishes the task before it finishes the run; message the run only once it has completed.
    await runIn(runId, 'completed');

    await sendMessage(runId, 'Deploy the docs with it too.');

    const task = await taskRow(taskId);
    const next = task?.currentRunId ?? '';
    expect(task?.finishedAt).toBeNull();
    expect(task?.stationId).toBe(DEPLOY);
    expect(next).not.toBe(runId);
    expect((await runRow(runId))?.state).toBe('completed');

    const queued = await runIn(next, 'queued');
    const dispatched = firstOf(
      await db
        .select()
        .from(schema.dispatch)
        .where(eq(schema.dispatch.id, next)),
    );
    expect(dispatched?.stationId).toBe(DEPLOY);
    expect(queued.workingCopyKey).toBe(`work/task-${taskId}`);
    expect(queued.spec).toMatchObject({
      briefing: expect.stringContaining(
        'Deploy the docs with it too.',
      ) as unknown,
      resume: { sessionId: 'session_1' },
    });

    await claimed(next);
  });

  it('puts to a person a task handed over as done at a station that opens pull requests, where it has none (DOP-20)', async () => {
    const { taskId, runId } = await aTaskWithLeasedRun(REVIEW);
    const token = await claimed(runId);
    await runner(token)
      .post(`/api/runs/${runId}/completion`, {
        exitCode: 0,
        outcome: 'ended',
        handover: { next: 'done', note: 'The change is sound.' },
        sessionId: 'session_1',
      })
      .expect(204);

    const item = await inboxItemOf(taskId);
    const task = await taskRow(taskId);
    expect(item).toBeDefined();
    expect(task?.finishedAt).toBeNull();
    expect(task?.stationId).toBe(REVIEW);
    const notes = await db
      .select({ body: schema.taskNote.body })
      .from(schema.taskNote)
      .where(eq(schema.taskNote.taskId, taskId));
    expect(notes.map((each) => each.body)).toContainEqual(
      expect.stringContaining(
        'handed over the task as done without opening a pull request',
      ),
    );
  });

  it('answers a conflict once the task has moved on from the run’s station', async () => {
    const { taskId, runId } = await aTaskWithLeasedRun();
    await claimed(runId);

    await http()
      .post(
        `/api/teams/${team.teamId.value}/lines/${DELIVERY}/tasks/${taskId}/move`,
      )
      .set(TEST_USER_HEADER, team.owner.value)
      .send({ stationId: BACKLOG, revision: 0 })
      .expect(200);

    const rejected = (await http()
      .post(`/api/teams/${team.teamId.value}/runs/${runId}/messages`)
      .set(TEST_USER_HEADER, team.owner.value)
      .send({ body: 'Drain it after all.' })
      .expect(409)) as Answer<{ readonly message: string }>;

    expect(rejected.body.message).toContain('has moved on from that station');
    expect((await taskRow(taskId))?.currentRunId).toBeNull();
  });
});

describe('a run queued while an earlier run of its task is still leased', () => {
  const claimsNext = async (): Promise<string[]> => {
    const claimed: string[] = [];
    const claims = app.get(RunClaims);

    for (let taken = 0; taken < 5; taken++) {
      const next = await claims.next(
        {
          runner: RunnerId.of(`runner-${randomUUID()}`),
          workspaceId: team.workspaceId,
          harnesses: [HarnessId.of('dev')],
          offer: RunnerOffer.of(['linux']),
          claims: 'any',
          source: null,
        },
        new Date(),
      );

      if (!next) {
        return claimed;
      }

      claimed.push(next.id.value);
    }

    return claimed;
  };

  it.each([
    ['the same station', BUILD],
    ['another station', DEPLOY],
  ])(
    'is claimed only once the earlier run has ended, so the two never share the task’s working copy, at %s',
    async (_, station) => {
      const { taskId, runId } = await aTaskWithLeasedRun();
      const token = await claimed(runId);
      const next = randomUUID();
      const [earlier] = await db
        .select()
        .from(schema.run)
        .where(eq(schema.run.id, runId));
      await insertRuns(db, {
        ...(earlier as typeof schema.run.$inferInsert),
        id: next,
        state: 'queued',
        claimedBy: null,
        leaseExpiresAt: null,
        attempt: 1,
        version: 0,
        createdAt: new Date(),
        updatedAt: new Date(),
      });
      await db.insert(schema.dispatch).values(
        aDispatch({
          runId: next,
          workspaceId: team.workspaceId.value,
          teamId: team.teamId.value,
          taskId,
          stationId: station,
        }),
      );
      await db
        .update(schema.task)
        .set({ currentRunId: next })
        .where(eq(schema.task.id, taskId));

      expect(await claimsNext()).not.toContain(next);

      await runner(token)
        .post(`/api/runs/${runId}/completion`, {
          exitCode: 0,
          outcome: 'stopped',
        })
        .expect(204);
      expect((await runRow(runId))?.state).not.toBe('claimed');

      expect(await claimsNext()).toContain(next);
    },
  );
});
