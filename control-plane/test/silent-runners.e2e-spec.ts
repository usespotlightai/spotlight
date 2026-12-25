import { createHash, randomUUID } from 'node:crypto';

import type { DrizzleDatabase } from '@platform/persistence/drizzle/drizzle.client';
import { DrizzleContext } from '@platform/persistence/drizzle/drizzle.context';
import { DrizzleRunnerReader } from '@runners/infrastructure/persistence/drizzle/readers/runner.reader';
import { DrizzleRunnerRepository } from '@runners/infrastructure/persistence/drizzle/repositories/runner.repository';
import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { openDatabase, type TestDatabase } from './support/database';
import * as schema from './support/schema';

const NOW = new Date('2026-12-20T12:00:00.000Z');

const WORKSPACE = 'ws_silent_runners';

const POOL = randomUUID();

const hoursAgo = (hours: number) => new Date(NOW.getTime() - hours * 3_600_000);

let database: TestDatabase;
let db: DrizzleDatabase;

const runner = (
  model: string,
  over: Partial<typeof schema.runner.$inferInsert>,
) => ({
  id: `runner_${model}`,
  workspaceId: WORKSPACE,
  poolId: POOL,
  tokenHash: createHash('sha256').update(model).digest('hex'),
  harnesses: ['codex'],
  supportedModels: { codex: [model] },
  claimBy: hoursAgo(99),
  startedAt: hoursAgo(100),
  ...over,
});

const working = (heard: number) => ({
  workKind: 'run' as const,
  workId: randomUUID(),
  claimedAt: hoursAgo(99.5),
  lastHeartbeatAt: hoursAgo(heard),
});

beforeAll(async () => {
  database = await openDatabase('silent_runners');
  db = database.db;
  await db
    .insert(schema.runner)
    .values([
      runner('silent', working(25)),
      runner('silent-longer', working(30)),
      runner('never-claimed', { hostId: 'HOST0000000000000001' }),
      runner('quiet-for-an-hour', working(1)),
      runner('at-work', working(0)),
      runner('ended-today', { ...working(25), endedAt: hoursAgo(2) }),
      runner('ended-before', { ...working(30), endedAt: hoursAgo(26) }),
      runner('waits', { startedAt: NOW, claimBy: hoursAgo(-1) }),
    ]);
}, 60_000);

afterAll(async () => {
  await database.close();
});

describe('the runners that Spotlight has not heard from for a day', () => {
  it('counts no model of them', async () => {
    const reader = new DrizzleRunnerReader(
      db,
      partial<ClockPort>({ now: () => NOW }),
      { platformEgressSet: false },
    );

    const models = await reader.supportedModels(WorkspaceId.of(WORKSPACE));

    expect([...(models.get('codex') ?? [])].sort()).toEqual([
      'at-work',
      'ended-today',
      'quiet-for-an-hour',
      'waits',
    ]);
  });

  it('finds those that are still open, the longest silent first', async () => {
    const runners = new DrizzleRunnerRepository(new DrizzleContext(db), {
      dispatch: async () => {},
    });

    const found = (max: number) =>
      runners
        .silentSince(hoursAgo(24), max)
        .then((each) => each.map((one) => one.id.value));

    expect(await found(10)).toEqual([
      'runner_never-claimed',
      'runner_silent-longer',
      'runner_silent',
    ]);
    expect(await found(1)).toEqual(['runner_never-claimed']);
  });
});
