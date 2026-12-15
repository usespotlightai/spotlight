import { randomUUID } from 'node:crypto';

import type { INestApplication } from '@nestjs/common';
import type { DrizzleDatabase } from '@platform/persistence/drizzle/drizzle.client';
import { DRIZZLE } from '@platform/persistence/drizzle/drizzle.constants';
import {
  TRIALABLE_RUNS,
  type TrialableRunsPort,
} from '@work/application/ports/trialable-runs.port';
import { DrizzleTaskRepository } from '@work/infrastructure/persistence/drizzle/repositories/task.repository';
import { eq, ne } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { openApp, served, TEST_USER_HEADER } from './support/app';
import { bodyOf } from './support/body';
import { eventually } from './support/eventually';
import { deleteRunnersOf } from './support/runners';
import { aDispatch, requestedByTask } from './support/runs';
import * as schema from './support/schema';
import { insertStations } from './support/stations';
import { createTeam } from './support/team';

const HOST = `host-unfetched-${randomUUID().slice(0, 8)}`;
const IMAGE = 'ghcr.io/acme/runner:main';
const POOL_TOKEN = `${'u'.repeat(8)}${randomUUID().replaceAll('-', '')}`;
const DELIVERY = randomUUID();
const BUILD = randomUUID();

const REFUSED =
  "The runner couldn't prepare the run. Error: prepare: git fetch in api: exit status 128: remote: Repository 'acme/api' is disabled.\nremote: Please ask the owner to check their account.\nfatal: unable to access 'http://127.0.0.1:40047/run/api/': The requested URL returned error: 403";
const UNTRUSTED =
  "The runner couldn't prepare the run. Error: prepare: git fetch in api: exit status 128: fatal: detected dubious ownership in repository at '/workspace/api/.git'";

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

const claimed = async (runId: string): Promise<string> => {
  const assignment = await eventually(async () => {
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
  });

  expect(assignment.work.run.id).toBe(runId);

  return assignment.token;
};

const setupFailed = async (runId: string, message: string) => {
  const token = await claimed(runId);

  await http()
    .post(`/api/runs/${runId}/completion`)
    .set('Authorization', `Bearer ${token}`)
    .send({ exitCode: -1, outcome: 'setup-failed', message })
    .expect(204);
};

const stored = async (runId: string) => {
  const [row] = await db
    .select({
      state: schema.run.state,
      attempt: schema.run.attempt,
      unfetchedAttempts: schema.run.unfetchedAttempts,
      claimableFrom: schema.run.claimableFrom,
      failure: schema.run.failure,
      failureAttempts: schema.run.failureAttempts,
    })
    .from(schema.run)
    .where(eq(schema.run.id, runId));

  return row;
};

const waitedOut = (runId: string) =>
  db
    .update(schema.run)
    .set({ claimableFrom: new Date(Date.now() - 1_000) })
    .where(eq(schema.run.id, runId));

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

beforeAll(async () => {
  app = await openApp();
  db = app.get(DRIZZLE);
  team = await createTeam(
    db,
    app.get(DrizzleTaskRepository),
    `unfetched-${randomUUID().slice(0, 8)}`,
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

afterAll(async () => {
  await deleteRunnersOf(db, team.workspaceId.value);
  await app.close();
});

describe('a run whose runner GitHub refused a fetch (R11-P3-1)', () => {
  it('goes back on the queue after a wait, and a later attempt runs it', async () => {
    const { runId } = await aTaskWithQueuedRun();
    const before = Date.now();

    await setupFailed(runId, REFUSED);

    const again = await stored(runId);
    expect(again).toMatchObject({
      state: 'queued',
      attempt: 2,
      unfetchedAttempts: [1],
      failure: null,
    });
    expect(again.claimableFrom?.getTime()).toBeGreaterThanOrEqual(
      before + 30_000,
    );

    await waitedOut(runId);
    await claimed(runId);
  });

  it('hands the task to a person in one sentence once GitHub refused every attempt', async () => {
    const { taskId, runId } = await aTaskWithQueuedRun();

    for (let attempt = 1; attempt <= 4; attempt += 1) {
      await setupFailed(runId, REFUSED);
      await waitedOut(runId);
    }

    expect(await stored(runId)).toMatchObject({
      state: 'failed',
      failure: 'unfetched',
      failureAttempts: 4,
      unfetchedAttempts: [1, 2, 3],
    });
    expect(await notesOn(taskId)).toEqual([
      'Git kept failing to fetch the repository; answer the task to try again.',
    ]);
  });

  it('fails a run at once whose setup failed for its own reasons', async () => {
    const { runId } = await aTaskWithQueuedRun();

    await setupFailed(runId, UNTRUSTED);

    expect(await stored(runId)).toMatchObject({
      state: 'failed',
      failure: 'unprepared',
      unfetchedAttempts: [],
    });
  });

  it('is none of the station’s recent runs, which still reach back to an earlier run that worked and failed', async () => {
    const { taskId, runId: worked } = await aTaskWithQueuedRun();
    const token = await claimed(worked);

    await http()
      .post(`/api/runs/${worked}/completion`)
      .set('Authorization', `Bearer ${token}`)
      .send({ exitCode: 1, outcome: 'failed', message: 'The tests failed.' })
      .expect(204);
    expect(await notesOn(taskId)).toEqual([
      'The run failed: The tests failed.',
    ]);
    await db
      .update(schema.dispatch)
      .set({ orderedAt: new Date('2026-01-01T00:00:00.000Z') })
      .where(eq(schema.dispatch.id, worked));

    const recent = await eventually(async () => {
      const found = await app
        .get<TrialableRunsPort>(TRIALABLE_RUNS, { strict: false })
        .recentAt(team.workspaceId.value, BUILD, 1);

      return found.length > 0 ? found : null;
    });

    expect(recent.map((each) => each.runId)).toEqual([worked]);
  });
});
