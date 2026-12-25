import { createHash, randomUUID } from 'node:crypto';

import type { INestApplication } from '@nestjs/common';
import { EventOutbox } from '@platform/events/event-outbox';
import type { DrizzleDatabase } from '@platform/persistence/drizzle/drizzle.client';
import { DRIZZLE } from '@platform/persistence/drizzle/drizzle.constants';
import { DrizzleContext } from '@platform/persistence/drizzle/drizzle.context';
import { EndSilentRunners } from '@runners/application/services/end-silent-runners.service';
import { DrizzleRunnerReader } from '@runners/infrastructure/persistence/drizzle/readers/runner.reader';
import { DrizzleRunnerRepository } from '@runners/infrastructure/persistence/drizzle/repositories/runner.repository';
import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import type { DomainEvent } from '@shared-kernel/domain/events/domain-event';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { present } from '@shared-kernel/domain/present.fake-spec';
import { RunnerId } from '@shared-kernel/domain/value-objects/runner-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { openApp } from './support/app';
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
      { platformEgressSet: false, platformPoolSet: false },
    );

    const models = await reader.supportedModels(WorkspaceId.of(WORKSPACE));

    expect([...(models.get('codex') ?? [])].sort()).toEqual([
      'at-work',
      'ended-today',
      'quiet-for-an-hour',
      'waits',
    ]);
  });

  it('finds those that are still open, page by page', async () => {
    const runners = new DrizzleRunnerRepository(new DrizzleContext(db), {
      dispatch: async () => {},
    });

    const found = (after: string | null, max: number) =>
      runners
        .silentIds(
          hoursAgo(24),
          after === null ? null : RunnerId.of(after),
          max,
        )
        .then((each) => each.map((one) => one.value));

    const first = await found(null, 2);
    const rest = await found(present(first[1]), 2);

    expect(first).toHaveLength(2);
    expect(rest).toHaveLength(1);
    expect([...first, ...rest].sort()).toEqual([
      'runner_never-claimed',
      'runner_silent',
      'runner_silent-longer',
    ]);
  });
});

describe('ending the runners that Spotlight has not heard from for a day', () => {
  const now = new Date();
  const ago = (hours: number) => new Date(now.getTime() - hours * 3_600_000);
  const lastHeard = ago(30);
  const silent = (
    name: string,
    over: Partial<typeof schema.runner.$inferInsert> = {},
  ) =>
    runner(name, {
      workKind: 'run',
      workId: randomUUID(),
      startedAt: ago(100),
      claimBy: ago(99),
      claimedAt: ago(99.5),
      lastHeartbeatAt: lastHeard,
      ...over,
    });

  let app: INestApplication;
  let stored: DrizzleDatabase;

  beforeAll(async () => {
    app = await openApp();
    stored = app.get<DrizzleDatabase>(DRIZZLE);
  }, 120_000);

  afterAll(async () => {
    await app.close();
  });

  it('ends one that had work as lost when it was last heard, removes one that never took work, and leaves one that comes back or that it cannot read', async () => {
    await stored.insert(schema.runner).values([
      silent('a-unreadable', { supportedModels: {}, lastHeartbeatAt: ago(40) }),
      silent('b-lost'),
      silent('c-idle', {
        workKind: null,
        workId: null,
        claimedAt: null,
        lastHeartbeatAt: null,
      }),
      silent('d-back'),
    ]);

    const runners = app.get(DrizzleRunnerRepository);
    const find = runners.find.bind(runners);

    // It is heard from after the sweep saw it silent, and before the sweep reads it again.
    const finding = vi.spyOn(runners, 'find').mockImplementation(async (id) => {
      if (id.value === 'runner_d-back') {
        await stored
          .update(schema.runner)
          .set({ lastHeartbeatAt: now })
          .where(eq(schema.runner.id, id.value));
      }
      return find(id);
    });

    const outbox = app.get(EventOutbox);
    const record = outbox.record.bind(outbox);
    const told: DomainEvent[] = [];
    const recording = vi
      .spyOn(outbox, 'record')
      .mockImplementation(async (events) => {
        await record(events);
        told.push(...events.filter((each) => each.kind === 'runner.ended'));
      });

    try {
      expect(await app.get(EndSilentRunners).endSilent()).toBe(2);
    } finally {
      finding.mockRestore();
      recording.mockRestore();
    }

    expect(
      await stored
        .select({ id: schema.runner.id, endedAt: schema.runner.endedAt })
        .from(schema.runner)
        .where(eq(schema.runner.workspaceId, WORKSPACE))
        .orderBy(schema.runner.id),
    ).toEqual([
      { id: 'runner_a-unreadable', endedAt: null },
      { id: 'runner_b-lost', endedAt: lastHeard },
      { id: 'runner_d-back', endedAt: null },
    ]);

    // The outbox keeps no row of them, as nobody hears of the end of a runner yet.
    expect(told).toMatchObject([
      {
        kind: 'runner.ended',
        runnerId: { value: 'runner_b-lost' },
        ending: 'lost',
        endedAt: lastHeard,
      },
      {
        kind: 'runner.ended',
        runnerId: { value: 'runner_c-idle' },
        ending: 'released',
        work: null,
      },
    ]);
  });
});
