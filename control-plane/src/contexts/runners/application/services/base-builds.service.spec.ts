import { BaseBuilds } from '@runners/application/services/base-builds.service';
import { aHost } from '@runners/domain/aggregates/runner-pool.fake-spec';
import {
  storedSandboxes,
  tokenHashOf,
} from '@runners/domain/aggregates/sandbox.fake-spec';
import { BaseAlreadyBuiltError } from '@runners/domain/exceptions/base-already-built.error';
import { HostId } from '@runners/domain/value-objects/host-id.vo';
import type { LoggerPort } from '@shared-kernel/application/ports/logger.port';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { RunnerOffer } from '@shared-kernel/domain/value-objects/runner-offer.vo';
import { describe, expect, it, vi } from 'vitest';

const NOW = new Date('2026-12-09T10:00:00.000Z');

const later = (ms: number): Date => new Date(NOW.getTime() + ms);

const HOST = HostId.of('01J8ZQ4Y7N3K5V2W9X6RTBHCDE');

const POOL = { kind: 'pool' as const, id: 'pool_1' };

const order = (
  input: { name?: string; store?: string; workspaceId?: string } = {},
) => ({
  warm: {
    workspaceId: input.workspaceId ?? 'ws_1',
    lineId: 'line_1',
    placement: {
      labelGroups: [['gpu']],
      image: null,
      workingCopies: { kind: 'spotlight' as const },
    },
    checkouts: [{ path: 'widgets', setup: 'npm ci' }],
    fingerprint: 'fingerprint_1',
  },
  requester: POOL,
  store: input.store ?? 's3://team-a',
  name: input.name ?? 'base-v1',
  from: null,
});

const building = () => {
  const { stored, sandboxes } = storedSandboxes();
  let next = 0;
  const service = new BaseBuilds(
    sandboxes,
    { generate: () => `sandbox_b${++next}` },
    partial<LoggerPort>({ info: vi.fn(), warn: vi.fn(), error: vi.fn() }),
  );
  const place = async (id: string) => {
    const found = stored.get(id);

    if (found) {
      await sandboxes.save(
        found.placeWarmOn(
          aHost({ id: HOST, at: NOW, sandboxes: [id] }),
          RunnerOffer.of(['gpu']),
          tokenHashOf(id),
          NOW,
        ),
      );
    }
  };
  const built = async (id: string) => {
    await place(id);
    await service.report(
      id,
      POOL,
      HOST.value,
      {
        outcome: 'built',
        error: null,
        timings: { open: 1, warm: 2, snapshot: 3, close: 4 },
      },
      later(60_000),
    );
  };

  return { service, built, place };
};

describe('BaseBuilds', () => {
  it('refuses a name that the store already holds as a built base', async () => {
    const { service, built } = building();
    const first = await service.request(order(), NOW);
    await built(first.id);

    await expect(service.request(order(), later(120_000))).rejects.toThrow(
      new BaseAlreadyBuiltError('base-v1', 's3://team-a'),
    );
    await expect(
      service.request(order({ store: 's3://team-b' }), later(120_000)),
    ).resolves.toMatchObject({ name: 'base-v1', state: 'building' });
  });

  it('takes a name built in another workspace', async () => {
    const { service, built } = building();
    const first = await service.request(order(), NOW);
    await built(first.id);

    await expect(
      service.request(order({ workspaceId: 'ws_2' }), later(120_000)),
    ).resolves.toMatchObject({ name: 'base-v1', state: 'building' });
  });

  it('says for how long it refuses a name built before', () => {
    expect(new BaseAlreadyBuiltError('base-v1', 's3://team-a').message).toBe(
      'A base named base-v1 was built in store s3://team-a in the last 24 hours. Choose another name.',
    );
  });

  it('lets the pool or trust that ordered a placed build fetch for its line', async () => {
    const { service, place } = building();
    const ordered = await service.request(order(), NOW);

    await expect(service.fetching(ordered.id, POOL, NOW)).resolves.toBeNull();

    await place(ordered.id);

    await expect(service.fetching(ordered.id, POOL, NOW)).resolves.toEqual({
      workspaceId: 'ws_1',
      lineId: 'line_1',
    });
    await expect(
      service.fetching(ordered.id, { kind: 'pool', id: 'pool_2' }, NOW),
    ).resolves.toBeNull();
  });

  it('takes the name again once the build of it failed', async () => {
    const { service } = building();
    await service.request(order(), NOW);

    await expect(
      service.request(order(), later(15 * 60_000)),
    ).resolves.toMatchObject({ state: 'building' });
  });

  it('finds no build for an id that names no sandbox', async () => {
    const { service } = building();

    await expect(service.find(' ', POOL, NOW)).resolves.toBeNull();
    await expect(
      service.report(
        ' ',
        POOL,
        HOST.value,
        { outcome: 'built', error: null, timings: {} },
        NOW,
      ),
    ).resolves.toBeNull();
  });
});
