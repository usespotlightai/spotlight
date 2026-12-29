import { randomUUID } from 'node:crypto';

import {
  WAKE_UPS,
  type WakeUpsPort,
} from '@agents/application/ports/wake-ups.port';
import type { INestApplication } from '@nestjs/common';
import type { DrizzleDatabase } from '@platform/persistence/drizzle/drizzle.client';
import { DRIZZLE } from '@platform/persistence/drizzle/drizzle.constants';
import { RunLeases } from '@runs/application/services/run-leases.service';
import { AgentId } from '@shared-kernel/domain/value-objects/agent-id.vo';
import { DrizzleTaskRepository } from '@work/infrastructure/persistence/drizzle/repositories/task.repository';
import { asc, eq, ne } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { openApp, served, TEST_USER_HEADER } from './support/app';
import { bodyOf } from './support/body';
import { eventually } from './support/eventually';
import { deleteRunnersOf } from './support/runners';
import * as schema from './support/schema';
import { createTeam } from './support/team';

const HOST = `host-overtaken-${randomUUID().slice(0, 8)}`;
const IMAGE = 'ghcr.io/acme/runner:main';
const POOL_TOKEN = `${'o'.repeat(8)}${randomUUID().replaceAll('-', '')}`;

let app: INestApplication;
let db: DrizzleDatabase;
let team: Awaited<ReturnType<typeof createTeam>>;

const asOwner = (path: string, body: object) =>
  served(app)
    .post(`/api/teams/${team.teamId.value}/${path}`)
    .set(TEST_USER_HEADER, team.owner.value)
    .send(body);

interface Work {
  readonly runId: string;
  readonly runner: (path: string, body: object) => Promise<unknown>;
}

// A runner takes the next run and starts it.
const taken = async (): Promise<Work> => {
  const assignment = await eventually(async () => {
    await db
      .update(schema.sandbox)
      .set({ state: 'gone', goneAt: new Date() })
      .where(ne(schema.sandbox.state, 'gone'));
    await served(app)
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
            harnesses: [{ id: 'claude-code', models: [] }],
          },
        ],
      })
      .expect(200);

    const answer = await served(app)
      .post('/api/hosts/claim')
      .set('Authorization', `Bearer ${POOL_TOKEN}`)
      .send({ host: HOST, image: IMAGE });

    return answer.status === 200
      ? bodyOf<{ token: string; work: { run: { id: string } } }>(answer)
      : null;
  });
  const runId = assignment.work.run.id;
  const runner = (path: string, body: object) =>
    served(app)
      .post(`/api/runs/${runId}/${path}`)
      .set('Authorization', `Bearer ${assignment.token}`)
      .send(body)
      .expect(204);

  await runner('image', {
    image: `ghcr.io/acme/runner@sha256:${'a'.repeat(64)}`,
  });

  return { runId, runner };
};

const finishes = async ({ runner }: Work): Promise<void> => {
  await runner('completion', {
    exitCode: 0,
    outcome: 'ended',
    sessionId: 'session_1',
  });
};

const runOf = async (runId: string) =>
  (await db.select().from(schema.run).where(eq(schema.run.id, runId)))[0];

beforeAll(async () => {
  app = await openApp();
  db = app.get(DRIZZLE);
  team = await createTeam(
    db,
    app.get(DrizzleTaskRepository),
    `overtaken-${randomUUID().slice(0, 8)}`,
  );
  await served(app)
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

describe('a wake-up whose run a person overtakes after its runner was lost', () => {
  it('gets another run after the person’s, and its agent is charged for both', async () => {
    const agent = bodyOf<{ id: string }>(
      await asOwner('agents', { name: 'Juno' }).expect(201),
    ).id;

    // It introduces itself in its main chat first.
    await finishes(await taken());

    const chatId = bodyOf<{ id: string }>(
      await asOwner('chats', {
        agentId: agent,
        harness: 'claude-code',
        body: 'Hello.',
      }).expect(201),
    ).id;

    await finishes(await taken());
    await eventually(async () => {
      const [chat] = await db
        .select()
        .from(schema.chat)
        .where(eq(schema.chat.id, chatId));

      return chat.currentRunId === null;
    });

    await app.get<WakeUpsPort>(WAKE_UPS).request({
      agentId: AgentId.of(agent),
      place: { kind: 'private', chatId, personId: team.owner.value },
      cause: {
        kind: 'task-ended',
        key: 'task_1',
        subject: 'Fix the build',
        instruction: null,
      },
    });

    const overtaken = await taken();

    await db
      .update(schema.run)
      .set({ leaseExpiresAt: new Date(Date.now() - 1_000) })
      .where(eq(schema.run.id, overtaken.runId));
    await app.get(RunLeases, { strict: false }).expireLeases(new Date());
    expect((await runOf(overtaken.runId)).state).toBe('queued');

    await asOwner(`chats/${chatId}/messages`, { body: 'Wait.' }).expect(204);

    await eventually(
      async () => (await runOf(overtaken.runId)).state === 'cancelled',
    );

    const persons = await taken();

    await finishes(persons);

    const again = await taken();

    await finishes(again);

    const [wakeUp] = await eventually(async () => {
      const all = await db
        .select()
        .from(schema.wakeUp)
        .where(eq(schema.wakeUp.agentId, agent));

      return all[0]?.state === 'ended' ? all : null;
    });

    expect(new Set([overtaken, persons, again].map((e) => e.runId)).size).toBe(
      3,
    );
    expect(wakeUp.runId).toBe(again.runId);

    const charges = await eventually(async () => {
      const all = await db
        .select()
        .from(schema.agentCharge)
        .where(eq(schema.agentCharge.agentId, agent))
        .orderBy(asc(schema.agentCharge.key));

      return all.length > 0 && all.every((each) => each.state === 'settled')
        ? all
        : null;
    });

    // No price came with their usage, so each costs what was reserved.
    expect(charges.map((each) => each.dollars)).toEqual([0.5, 0.5]);
  }, 60_000);
});
