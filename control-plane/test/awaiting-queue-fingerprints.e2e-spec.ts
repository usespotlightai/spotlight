import { randomUUID } from 'node:crypto';

import { DrizzleContext } from '@platform/persistence/drizzle/drizzle.context';
import type { QueueFingerprint } from '@runs/application/ports/awaiting-provision.port';
import { DrizzleAwaitingProvision } from '@runs/infrastructure/persistence/drizzle/readers/awaiting-provision.reader';
import { run } from '@runs/infrastructure/persistence/drizzle/schemas/run.schema';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { openDatabase, type TestDatabase } from './support/database';
import { requestedBySpec } from './support/runs';

const NOW = new Date('2026-01-02T03:04:05.000Z');

let database: TestDatabase;
let awaiting: DrizzleAwaitingProvision;

beforeAll(async () => {
  database = await openDatabase('awaiting_queue_fingerprints');
  awaiting = new DrizzleAwaitingProvision(new DrizzleContext(database.db));
}, 60_000);

afterAll(async () => {
  await database.close();
});

const aWorkspace = (): WorkspaceId =>
  WorkspaceId.of(`ws_${randomUUID().replaceAll('-', '')}`);

const queue = async (
  workspaceId: WorkspaceId,
  input: {
    readonly exclusive?: boolean;
    readonly requesterId?: string;
    readonly state?: 'queued' | 'claimed';
    readonly nextProvisionAttemptAt?: Date;
  } = {},
): Promise<string> => {
  const id = randomUUID();

  await database.db.insert(run).values({
    ...requestedBySpec(id),
    requesterId: input.requesterId ?? id,
    exclusive: input.exclusive ?? false,
    id,
    workspaceId: workspaceId.value,
    harness: 'dev',
    state: input.state ?? 'queued',
    nextProvisionAttemptAt: input.nextProvisionAttemptAt ?? null,
    placement: [],
    spec: {
      command: { executable: 'sh', args: [] },
      briefing: 'do the thing',
      handover: { options: [], noteLimit: 0 },
      resume: {},
    },
  });

  return id;
};

const saved = async (
  id: string,
  change: Partial<typeof run.$inferInsert> = {},
): Promise<void> => {
  await database.db
    .update(run)
    .set({ ...change, version: sql`${run.version} + 1` })
    .where(eq(run.id, id));
};

const fingerprintOf = async (
  workspaceId: WorkspaceId,
): Promise<QueueFingerprint | null | undefined> =>
  (await awaiting.queuesAwaiting(NOW)).find((each) =>
    each.workspaceId.equals(workspaceId),
  )?.fingerprint;

describe('the fingerprint of a queue the provision tick reads', () => {
  it('stays while nothing in the queue changes', async () => {
    const workspaceId = aWorkspace();

    await queue(workspaceId);
    await queue(workspaceId);

    const before = await fingerprintOf(workspaceId);

    expect(before).toBeDefined();
    await expect(fingerprintOf(workspaceId)).resolves.toEqual(before);
  });

  it('changes when a run joins the queue, changes in it or leaves it', async () => {
    const workspaceId = aWorkspace();
    const first = await queue(workspaceId);
    const prints = [await fingerprintOf(workspaceId)];

    await queue(workspaceId);
    prints.push(await fingerprintOf(workspaceId));

    await saved(first);
    prints.push(await fingerprintOf(workspaceId));

    await saved(first, { reservedFor: 'runner_1' });
    prints.push(await fingerprintOf(workspaceId));

    expect(new Set(prints.map((each) => JSON.stringify(each))).size).toBe(4);
  });

  it('leaves out a run whose next provision attempt is not due', async () => {
    const workspaceId = aWorkspace();

    await queue(workspaceId, {
      nextProvisionAttemptAt: new Date(NOW.getTime() + 60_000),
    });

    await expect(fingerprintOf(workspaceId)).resolves.toBeUndefined();
  });

  it('changes when the requester of a waiting exclusive run gets or loses a lease, and stays while the lease renews', async () => {
    const workspaceId = aWorkspace();
    const requesterId = `task_${randomUUID()}`;

    await queue(workspaceId, { exclusive: true, requesterId });
    await queue(aWorkspace(), { exclusive: true, state: 'claimed' });

    const free = await fingerprintOf(workspaceId);
    const leased = await queue(workspaceId, {
      exclusive: true,
      requesterId,
      state: 'claimed',
    });
    const whileLeased = await fingerprintOf(workspaceId);

    await saved(leased);
    const renewed = await fingerprintOf(workspaceId);

    await saved(leased, { state: 'completed', endedAt: NOW });
    const released = await fingerprintOf(workspaceId);

    expect(whileLeased?.leasedRequesters).not.toBe(free?.leasedRequesters);
    expect(renewed).toEqual(whileLeased);
    expect(released).toEqual(free);
  });
});
