import { randomUUID } from 'node:crypto';

import type { INestApplication } from '@nestjs/common';
import { EventDelivery } from '@platform/events/event-delivery';
import type { DrizzleDatabase } from '@platform/persistence/drizzle/drizzle.client';
import { DRIZZLE } from '@platform/persistence/drizzle/drizzle.constants';
import { DrizzleContext } from '@platform/persistence/drizzle/drizzle.context';
import {
  RUN_FACTS,
  type RunFactsPort,
} from '@runs/application/ports/run-facts.port';
import { RunLeases } from '@runs/application/services/run-leases.service';
import { DrizzleHarnessHoldRepository } from '@runs/infrastructure/persistence/drizzle/repositories/harness-hold.repository';
import { HarnessId } from '@shared-kernel/domain/value-objects/harness-id.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { DrizzleTaskRepository } from '@work/infrastructure/persistence/drizzle/repositories/task.repository';
import { and, eq, ne, sql } from 'drizzle-orm';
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
    .from(schema.harnessHold)
    .where(eq(schema.harnessHold.workspaceId, team.workspaceId.value));

  return row;
};

// The reset came, as far as the hold knows.
const resetCame = () =>
  db
    .update(schema.harnessHold)
    .set({
      since: new Date(Date.now() - 60 * 60_000),
      until: new Date(Date.now() - 1_000),
      opensAt: new Date(Date.now() - 1_000),
    })
    .where(eq(schema.harnessHold.workspaceId, team.workspaceId.value));

// A member asks to try the held dev harness again.
const retry = () =>
  http()
    .post(`/api/workspaces/${team.slug}/harnesses/retry`)
    .set(TEST_USER_HEADER, team.owner.value)
    .send({ harness: 'dev' })
    .expect(204);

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
      claimedBy: schema.run.claimedBy,
      heldAttempts: schema.run.heldAttempts,
      retryProbeAttempts: schema.run.retryProbeAttempts,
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
    .delete(schema.harnessHold)
    .where(eq(schema.harnessHold.workspaceId, team.workspaceId.value));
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
      heldAttempts: [1],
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
      (await holdOf()).probeRunId === null ? true : null,
    );

    const next = await eventually(claim);

    expect(await holdOf()).toMatchObject({ probeRunId: next.work.run.id });
  });

  it('knows the runner of the run let through only from the server that let it through, as one that does not know runners leaves the last one there', async () => {
    const { runId } = await aTaskWithQueuedRun();

    await limited(runId, resetsIn(60 * 60_000));
    await resetCame();
    const probe = await eventually(claim);
    const holds = new DrizzleHarnessHoldRepository(app.get(DrizzleContext));
    const found = async () =>
      (await holds.find(team.workspaceId, HarnessId.of('dev')))?.probe;

    expect(probe.work.run.id).toBe(runId);
    expect((await found())?.runner?.value).toBe(
      (await stored(runId)).claimedBy,
    );

    await db
      .update(schema.harnessHold)
      .set({ probedAt: new Date(Date.now() + 1_000) })
      .where(eq(schema.harnessHold.workspaceId, team.workspaceId.value));

    expect(await found()).toMatchObject({ runner: null });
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

  it('lets the next run through at once when a member retries, and holds again until the new reset, at no cost, when it meets the limit again (R11-P3-91)', async () => {
    const { runId } = await aTaskWithQueuedRun();

    await limited(runId, resetsIn(2 * 60 * 60_000));

    expect(await claim()).toBeNull();

    await retry();

    const probe = await eventually(claim);

    expect(probe.work.run.id).toBe(runId);
    expect(await claim()).toBeNull();

    const next = resetsIn(3 * 60 * 60_000);

    await http()
      .post(`/api/runs/${runId}/completion`)
      .set('Authorization', `Bearer ${probe.token}`)
      .send({ exitCode: 1, outcome: 'failed', message: limitedUntil(next) })
      .expect(204);

    expect(await holdOf()).toMatchObject({
      cause: 'usage-limit',
      until: next,
      strikes: 1,
      probeRunId: null,
    });
    expect(await stored(runId)).toMatchObject({
      state: 'queued',
      heldAttempts: [1],
      retryProbeAttempts: [2],
    });
    expect(await claim()).toBeNull();
  });

  it('refuses a retry for a few minutes after the last one met the limit again, and then lets the run through again at no cost (R11-P3-91)', async () => {
    const { runId } = await aTaskWithQueuedRun();

    await limited(runId, resetsIn(2 * 60 * 60_000));
    await retry();

    const probe = await eventually(claim);

    await http()
      .post(`/api/runs/${runId}/completion`)
      .set('Authorization', `Bearer ${probe.token}`)
      .send({
        exitCode: 1,
        outcome: 'failed',
        message: limitedUntil(resetsIn(2 * 60 * 60_000)),
      })
      .expect(204);
    await http()
      .post(`/api/workspaces/${team.slug}/harnesses/retry`)
      .set(TEST_USER_HEADER, team.owner.value)
      .send({ harness: 'dev' })
      .expect(409);

    expect(await claim()).toBeNull();

    await db
      .update(schema.harnessHold)
      .set({ retryCooldownUntil: new Date(Date.now() - 1_000) })
      .where(eq(schema.harnessHold.workspaceId, team.workspaceId.value));
    await retry();

    expect((await eventually(claim)).work.run.id).toBe(runId);
    expect(await stored(runId)).toMatchObject({
      heldAttempts: [1],
      retryProbeAttempts: [2],
    });
  });

  it('lets no second run through when a member retries twice before the first reports (R11-P3-91)', async () => {
    const { runId } = await aTaskWithQueuedRun();

    await limited(runId, resetsIn(2 * 60 * 60_000));
    await aTaskWithQueuedRun();

    for (const _second of [false, true]) {
      await retry();
    }

    await eventually(claim);
    await retry();

    expect(await claim()).toBeNull();
    expect(await holdOf()).toMatchObject({ strikes: 1 });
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
      heldAttempts: [1, 2, 3, 4, 5],
    });
    expect(await notesOn(taskId)).toEqual([
      'The usage limit kept stopping the run; answer the task to try again.',
    ]);
  });

  it('serves the hold to a control plane still on the old table name while a deploy rolls out (R11-P3-14)', async () => {
    const until = new Date(Date.now() + 60 * 60_000);

    await db.execute(
      sql`insert into "usage_limit_hold" ("workspace_id", "harness", "since", "until", "strikes", "opens_at", "version") values (${team.workspaceId.value}, 'dev', now(), ${until}, 1, ${until}, 1) on conflict do nothing`,
    );

    expect(await holdOf()).toMatchObject({ cause: 'usage-limit', strikes: 1 });
    await aTaskWithQueuedRun();
    expect(await claim()).toBeNull();
  });

  it('holds replays and searches too: a replay that met the limit stops the calibration queued behind it', async () => {
    const replay = await aReplayRun();

    await limited(replay, resetsIn(2 * 60 * 60_000));

    expect(await stored(replay)).toMatchObject({
      state: 'failed',
      failure: 'usage-limited',
      heldAttempts: [],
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

// What Claude Code said when the runner's token was bad, as the dev stack saw it on 24 runs at once.
const REJECTED =
  'Authentication required: Failed to authenticate. API Error: 401 Invalid bearer token';

const rejected = async (runId: string) => {
  const token = await claimed(runId);

  await http()
    .post(`/api/runs/${runId}/completion`)
    .set('Authorization', `Bearer ${token}`)
    .send({ exitCode: 1, outcome: 'failed', message: REJECTED })
    .expect(204);
};

describe('a run whose model provider rejected the runner’s credential (R11-P3-14)', () => {
  it('holds the harness, and waits a task’s run out as never its agent’s failure', async () => {
    const before = Date.now();
    const { runId } = await aTaskWithQueuedRun();

    await rejected(runId);

    const hold = await holdOf();

    expect(hold).toMatchObject({
      harness: 'dev',
      cause: 'rejected-credential',
      strikes: 1,
      probeRunId: null,
    });
    expect(hold.until.getTime()).toBeGreaterThanOrEqual(before + 15 * 60_000);
    expect(await stored(runId)).toMatchObject({
      state: 'queued',
      heldAttempts: [1],
      failure: null,
    });
    expect(await claim()).toBeNull();
    expect(await waitingOf(runId)).toMatchObject({
      reason: 'rejected-credential',
    });
  });

  it('lets the next run through at once when a member retries, and the rest once it reached its agent', async () => {
    const { runId } = await aTaskWithQueuedRun();

    await rejected(runId);
    await aTaskWithQueuedRun();

    expect(await claim()).toBeNull();

    await retry();

    const probe = await eventually(claim);

    expect(await claim()).toBeNull();

    await http()
      .post(`/api/runs/${probe.work.run.id}/completion`)
      .set('Authorization', `Bearer ${probe.token}`)
      .send({ exitCode: 0, outcome: 'ended' })
      .expect(204);

    expect((await eventually(claim)).work.run.id).not.toBe(probe.work.run.id);
  });

  it('lets no second run through when a member retries twice before the first reports', async () => {
    const { runId } = await aTaskWithQueuedRun();

    await rejected(runId);
    await aTaskWithQueuedRun();

    for (const _second of [false, true]) {
      await retry();
    }

    await eventually(claim);

    expect(await claim()).toBeNull();
    expect(await holdOf()).toMatchObject({ strikes: 1 });
  });

  it('refuses a retry that names no harness (R11-P3-91)', async () => {
    await http()
      .post(`/api/workspaces/${team.slug}/harnesses/retry`)
      .set(TEST_USER_HEADER, team.owner.value)
      .expect(422);
  });

  it('retries nothing for a caller who is no member of the workspace', async () => {
    await http()
      .post(`/api/workspaces/${team.slug}/harnesses/retry`)
      .set(TEST_USER_HEADER, randomUUID())
      .send({ harness: 'dev' })
      .expect(404);
  });

  const heldClaudeCode = async (
    cause: 'usage-limit' | 'rejected-credential',
  ) => {
    const until = new Date(Date.now() + 60 * 60_000);

    await db.insert(schema.harnessHold).values({
      workspaceId: team.workspaceId.value,
      harness: 'claude-code',
      cause,
      since: new Date(),
      until,
      strikes: 1,
      opensAt: until,
      version: 1,
    });
  };

  const secretChanged = async (name: string) => {
    await db
      .delete(schema.secret)
      .where(
        and(
          eq(schema.secret.workspaceId, team.workspaceId.value),
          eq(schema.secret.name, name),
        ),
      );
    await http()
      .post(`/api/v1/resources/workspaces/${team.workspaceId.value}/secrets`)
      .set(TEST_USER_HEADER, team.owner.value)
      .set('Idempotency-Key', randomUUID())
      .send({ name, valueWo: 'sk-ant-oat01-new', valueWoVersion: 1 })
      .expect(201);
    await app.get(EventDelivery).drain(5_000);
  };

  const claudeCodeOpen = async (): Promise<boolean> => {
    const holds = await db
      .select()
      .from(schema.harnessHold)
      .where(
        and(
          eq(schema.harnessHold.workspaceId, team.workspaceId.value),
          eq(schema.harnessHold.harness, 'claude-code'),
        ),
      );

    return holds.some((hold) => hold.opensAt.getTime() <= Date.now());
  };

  it('lets a harness try again when the workspace secret it takes as its key changes', async () => {
    await heldClaudeCode('rejected-credential');

    await secretChanged('CLAUDE_CODE_OAUTH_TOKEN');

    expect(await eventually(claudeCodeOpen)).toBe(true);
  });

  it('keeps the harness held when a secret it does not take as its key changes', async () => {
    await heldClaudeCode('rejected-credential');

    await secretChanged('NPM_TOKEN');

    expect(await claudeCodeOpen()).toBe(false);
  });

  it('keeps a usage limit’s hold when the harness’s key changes', async () => {
    await heldClaudeCode('usage-limit');

    await secretChanged('CLAUDE_CODE_OAUTH_TOKEN');

    expect(await claudeCodeOpen()).toBe(false);
  });

  it('ends a replay as infrastructure, and holds the calibration queued behind it', async () => {
    const replay = await aReplayRun();

    await rejected(replay);

    expect(await stored(replay)).toMatchObject({
      state: 'failed',
      failure: 'credential-rejected',
      heldAttempts: [],
    });
    expect(await holdOf()).toMatchObject({ cause: 'rejected-credential' });

    const queued = [await aReplayRun(), await aSearchRun()];

    expect(await claim()).toBeNull();
    for (const runId of queued) {
      expect(await waitingOf(runId)).toMatchObject({
        reason: 'rejected-credential',
      });
    }
  });

  it('hands the task to a person in one sentence once the credential was rejected on every attempt', async () => {
    const { taskId, runId } = await aTaskWithQueuedRun();

    for (let attempt = 1; attempt <= 6; attempt += 1) {
      await rejected(runId);
      await resetCame();
    }

    expect(await stored(runId)).toMatchObject({
      state: 'failed',
      failure: 'credential-rejected',
      failureAttempts: 6,
    });
    expect(await notesOn(taskId)).toEqual([
      'The model provider rejected the runner’s credential; fix it, then answer the task to try again.',
    ]);
  });
});
