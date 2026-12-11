import { randomUUID } from 'node:crypto';

import type { INestApplication } from '@nestjs/common';
import type { DrizzleDatabase } from '@platform/persistence/drizzle/drizzle.client';
import { DRIZZLE } from '@platform/persistence/drizzle/drizzle.constants';
import {
  RUN_FACTS,
  type RunFactsPort,
} from '@runs/application/ports/run-facts.port';
import { RunLeases } from '@runs/application/services/run-leases.service';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { DrizzleTaskRepository } from '@work/infrastructure/persistence/drizzle/repositories/task.repository';
import { and, eq, ne } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { openApp, served, TEST_USER_HEADER } from './support/app';
import { bodyOf } from './support/body';
import { eventually } from './support/eventually';
import { deleteRunnersOf } from './support/runners';
import {
  aDispatch,
  requestedByReplay,
  requestedBySearch,
  requestedByTask,
} from './support/runs';
import * as schema from './support/schema';
import { insertStations } from './support/stations';
import { createTeam } from './support/team';

const HOST = `host-usagehold-${randomUUID().slice(0, 8)}`;
const IMAGE = 'ghcr.io/acme/runner:main';
const POOL_TOKEN = `${'h'.repeat(8)}${randomUUID().replaceAll('-', '')}`;
const DELIVERY = randomUUID();
const BUILD = randomUUID();

const resetsIn = (ms: number): Date => {
  const at = new Date(Date.now() + ms);
  at.setUTCSeconds(0, 0);

  return at;
};

// What Claude Code says when the account met its 5-hour limit, as the dev stack saw it.
const limitedUntil = (reset: Date): string => {
  const hours = reset.getUTCHours();
  const minutes = String(reset.getUTCMinutes()).padStart(2, '0');

  return `Internal error: You've hit your 5-hour limit · resets ${hours % 12 || 12}:${minutes}${hours < 12 ? 'am' : 'pm'} (UTC)`;
};

// A run of an earlier test that no claim here may take.
const PARKED = new Date('2100-01-01T00:00:00.000Z');

let app: INestApplication;
let db: DrizzleDatabase;
let team: Awaited<ReturnType<typeof createTeam>>;

const http = () => served(app);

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
          harnesses: [{ id: 'dev', models: [] }],
        },
      ],
    })
    .expect(200);
};

const claim = async (): Promise<{
  token: string;
  work: { run: { id: string } };
} | null> => {
  await db
    .update(schema.sandbox)
    .set({ state: 'gone', goneAt: new Date() })
    .where(ne(schema.sandbox.state, 'gone'));
  await heartbeat();

  const answer = await http()
    .post('/api/hosts/claim')
    .set('Authorization', `Bearer ${POOL_TOKEN}`)
    .send({ host: HOST, image: IMAGE });

  return answer.status === 200
    ? bodyOf<{ token: string; work: { run: { id: string } } }>(answer)
    : null;
};

const claimed = async (runId: string): Promise<string> => {
  const assignment = await eventually(claim);

  expect(assignment.work.run.id).toBe(runId);

  return assignment.token;
};

const limited = async (runId: string, reset: Date) => {
  const token = await claimed(runId);

  await http()
    .post(`/api/runs/${runId}/completion`)
    .set('Authorization', `Bearer ${token}`)
    .send({ exitCode: 1, outcome: 'failed', message: limitedUntil(reset) })
    .expect(204);
};

const holdOf = async () => {
  const [row] = await db
    .select()
    .from(schema.usageLimitHold)
    .where(eq(schema.usageLimitHold.workspaceId, team.workspaceId.value));

  return row;
};

// The reset came, as far as the hold knows.
const resetCame = () =>
  db
    .update(schema.usageLimitHold)
    .set({
      since: new Date(Date.now() - 60 * 60_000),
      until: new Date(Date.now() - 1_000),
      opensAt: new Date(Date.now() - 1_000),
    })
    .where(eq(schema.usageLimitHold.workspaceId, team.workspaceId.value));

const waitingOf = async (runId: string) => {
  const [facts] = await app
    .get<RunFactsPort>(RUN_FACTS, { strict: false })
    .of([RunId.of(runId)]);

  return facts.waiting ?? null;
};

const stored = async (runId: string) => {
  const [row] = await db
    .select({
      state: schema.run.state,
      attempt: schema.run.attempt,
      limitedAttempts: schema.run.limitedAttempts,
      failure: schema.run.failure,
      failureAttempts: schema.run.failureAttempts,
    })
    .from(schema.run)
    .where(eq(schema.run.id, runId));

  return row;
};

const notesOn = (taskId: string) =>
  eventually(async () => {
    const notes = await db
      .select({ body: schema.taskNote.body })
      .from(schema.taskNote)
      .where(eq(schema.taskNote.taskId, taskId));

    return notes.length > 0 ? notes.map((each) => each.body) : null;
  });

const aTaskWithQueuedRun = async (): Promise<{
  taskId: string;
  runId: string;
}> => {
  const taskId = randomUUID();
  const runId = randomUUID();

  await db.insert(schema.task).values({
    id: taskId,
    branch: `feat/test-${taskId}`,
    openedFrom: 'person',
    workspaceId: team.workspaceId.value,
    stationId: BUILD,
    title: 'Drain the queue',
    originStationId: BUILD,
    createdById: team.owner.value,
    assigneeId: team.owner.value,
    currentRunId: runId,
  });
  await db.insert(schema.run).values({
    ...requestedByTask(taskId, { teamId: team.teamId.value }),
    id: runId,
    workspaceId: team.workspaceId.value,
    harness: 'dev',
    state: 'queued',
    placement: [['linux']],
    spec: {
      command: { executable: 'sh', args: [] },
      briefing: 'Drain the queue.',
      handover: { options: ['review'], noteLimit: 0 },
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
    }),
  );

  return { taskId, runId };
};

// A replay's or search's run, which a calibrating search queues by the hundred on the same subscription.
const aReplayishRun = async (
  requested: (runId: string) => ReturnType<typeof requestedByReplay>,
): Promise<string> => {
  const runId = randomUUID();

  await db.insert(schema.run).values({
    ...requested(runId),
    id: runId,
    workspaceId: team.workspaceId.value,
    harness: 'dev',
    state: 'queued',
    placement: [['linux']],
    spec: {
      command: { executable: 'sh', args: [] },
      briefing: 'Replay the run.',
      handover: { options: [], noteLimit: 0 },
      resume: {},
    },
  });

  return runId;
};

const aReplayRun = () =>
  aReplayishRun((runId) => requestedByReplay(runId, team.teamId.value));

const aSearchRun = () =>
  aReplayishRun((runId) =>
    requestedBySearch({ runId, searchId: randomUUID() }, team.teamId.value),
  );

beforeAll(async () => {
  app = await openApp();
  db = app.get(DRIZZLE);
  team = await createTeam(
    db,
    app.get(DrizzleTaskRepository),
    `usagehold-${randomUUID().slice(0, 8)}`,
  );

  await db.insert(schema.line).values({
    id: DELIVERY,
    workspaceId: team.workspaceId.value,
    teamId: team.teamId.value,
    key: 'delivery',
    name: 'Delivery',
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
      harness: 'dev',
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

  await http()
    .post(`/api/v1/resources/workspaces/${team.workspaceId.value}/runner-pools`)
    .set(TEST_USER_HEADER, team.owner.value)
    .set('Idempotency-Key', randomUUID())
    .send({ key: 'hosts', labels: ['linux'], token: POOL_TOKEN })
    .expect(201);
}, 60_000);

beforeEach(async () => {
  await db
    .delete(schema.usageLimitHold)
    .where(eq(schema.usageLimitHold.workspaceId, team.workspaceId.value));
  await db
    .update(schema.run)
    .set({ claimableFrom: PARKED })
    .where(
      and(
        eq(schema.run.workspaceId, team.workspaceId.value),
        eq(schema.run.state, 'queued'),
      ),
    );
});

afterAll(async () => {
  await deleteRunnersOf(db, team.workspaceId.value);
  await app.close();
});

describe('a run whose model account met its usage limit (R11-P3-4)', () => {
  it('holds the harness until the limit resets, and waits a task’s run out rather than failing it', async () => {
    const reset = resetsIn(2 * 60 * 60_000);
    const { runId } = await aTaskWithQueuedRun();
    const { runId: next } = await aTaskWithQueuedRun();

    await db
      .update(schema.run)
      .set({ claimableFrom: PARKED })
      .where(eq(schema.run.id, next));
    await limited(runId, reset);
    await db
      .update(schema.run)
      .set({ claimableFrom: null })
      .where(eq(schema.run.id, next));

    expect(await holdOf()).toMatchObject({
      harness: 'dev',
      until: reset,
      opensAt: reset,
      strikes: 1,
      probeRunId: null,
    });
    expect(await stored(runId)).toMatchObject({
      state: 'queued',
      attempt: 2,
      limitedAttempts: [1],
      failure: null,
    });
    expect(await claim()).toBeNull();
    expect(await waitingOf(next)).toMatchObject({
      reason: 'usage-limit',
      until: reset,
    });
  });

  it('lets one run through once the limit resets, and the rest only once that run did not meet it', async () => {
    const { runId } = await aTaskWithQueuedRun();

    await limited(runId, resetsIn(60 * 60_000));
    await resetCame();

    const { runId: other } = await aTaskWithQueuedRun();
    const probe = await eventually(claim);

    expect([runId, other]).toContain(probe.work.run.id);
    expect(await holdOf()).toMatchObject({ probeRunId: probe.work.run.id });
    expect(await claim()).toBeNull();

    await http()
      .post(`/api/runs/${probe.work.run.id}/completion`)
      .set('Authorization', `Bearer ${probe.token}`)
      .send({ exitCode: 1, outcome: 'failed', message: 'The tests failed.' })
      .expect(204);

    expect((await eventually(claim)).work.run.id).not.toBe(probe.work.run.id);
  });

  it('lets the next claim through when the run let through lost its lease before it showed anything', async () => {
    const { runId } = await aTaskWithQueuedRun();

    await limited(runId, resetsIn(60 * 60_000));
    await resetCame();

    const probe = await eventually(claim);

    expect(await claim()).toBeNull();

    await db
      .update(schema.run)
      .set({ leaseExpiresAt: new Date(Date.now() - 1_000) })
      .where(eq(schema.run.id, probe.work.run.id));
    await app.get(RunLeases, { strict: false }).expireLeases(new Date());

    await eventually(async () =>
      (await holdOf())?.probeRunId === null ? true : null,
    );

    const next = await eventually(claim);

    expect(await holdOf()).toMatchObject({ probeRunId: next.work.run.id });
  });

  it('lets only one of the claims racing for a hold that just expired through', async () => {
    const { runId } = await aTaskWithQueuedRun();

    await limited(runId, resetsIn(60 * 60_000));
    await aTaskWithQueuedRun();
    await aTaskWithQueuedRun();
    await resetCame();
    await db
      .update(schema.sandbox)
      .set({ state: 'gone', goneAt: new Date() })
      .where(ne(schema.sandbox.state, 'gone'));
    await heartbeat();

    const answers = await Promise.all(
      [1, 2, 3].map(() =>
        http()
          .post('/api/hosts/claim')
          .set('Authorization', `Bearer ${POOL_TOKEN}`)
          .send({ host: HOST, image: IMAGE }),
      ),
    );

    expect(answers.filter((each) => each.status === 200)).toHaveLength(1);
  });

  it('hands the task to a person in one sentence once the limit stopped every attempt', async () => {
    const { taskId, runId } = await aTaskWithQueuedRun();

    for (let attempt = 1; attempt <= 6; attempt += 1) {
      await limited(runId, resetsIn(60 * 60_000));
      await resetCame();
    }

    expect(await stored(runId)).toMatchObject({
      state: 'failed',
      failure: 'usage-limited',
      failureAttempts: 6,
      limitedAttempts: [1, 2, 3, 4, 5],
    });
    expect(await notesOn(taskId)).toEqual([
      'The usage limit kept stopping the run; answer the task to try again.',
    ]);
  });

  it('holds replays and searches too: a replay that met the limit stops the calibration queued behind it', async () => {
    const replay = await aReplayRun();

    await limited(replay, resetsIn(2 * 60 * 60_000));

    expect(await stored(replay)).toMatchObject({
      state: 'failed',
      failure: 'usage-limited',
      limitedAttempts: [],
    });
    expect(await holdOf()).toMatchObject({ harness: 'dev', strikes: 1 });

    const queued = [await aReplayRun(), await aReplayRun(), await aSearchRun()];

    expect(await claim()).toBeNull();
    for (const runId of queued) {
      expect(await stored(runId)).toMatchObject({ state: 'queued' });
      expect(await waitingOf(runId)).toMatchObject({ reason: 'usage-limit' });
    }

    await resetCame();

    expect(queued).toContain((await eventually(claim)).work.run.id);
    expect(await claim()).toBeNull();
  });
});
