import { BaseBuilds } from '@runners/application/services/base-builds.service';
import { aHost } from '@runners/domain/aggregates/runner-pool.fake-spec';
import {
  storedSandboxes,
  tokenHashOf,
} from '@runners/domain/aggregates/sandbox.fake-spec';
import { BaseAlreadyBuiltError } from '@runners/domain/exceptions/base-already-built.error';
import { InvalidBaseBuildError } from '@runners/domain/exceptions/invalid-base-build.error';
import { SandboxVersionConflictError } from '@runners/domain/exceptions/sandbox-version-conflict.error';
import { BASE_NAME_REUSE_MS } from '@runners/domain/value-objects/base-build.vo';
import { HostId } from '@runners/domain/value-objects/host-id.vo';
import {
  toSandbox,
  toSandboxRow,
} from '@runners/infrastructure/persistence/drizzle/mappers/sandbox.mapper';
import type { LoggerPort } from '@shared-kernel/application/ports/logger.port';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { RunnerOffer } from '@shared-kernel/domain/value-objects/runner-offer.vo';
import { WorkingCopyStoreName } from '@shared-kernel/domain/value-objects/working-copy-names.vo';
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
      workingCopies: {
        kind: 'store' as const,
        store: input.store ?? 's3://team-a',
      },
    },
    checkouts: [{ path: 'widgets', setup: 'npm ci' }],
    fingerprint: 'fingerprint_1',
  },
  requester: POOL,
  repositories: ['acme/widgets'],
  store: input.store ?? 's3://team-a',
  name: input.name ?? 'base-v1',
  from: null,
});

const building = () => {
  const { stored, sandboxes } = storedSandboxes({
    storedAs: (sandbox) => toSandbox(toSandboxRow(sandbox)),
  });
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
          RunnerOffer.of(['gpu']).keeping(
            found.base?.store ?? WorkingCopyStoreName.of('s3://team-a'),
          ),
          tokenHashOf(id),
          null,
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

  return { service, built, place, stored, sandboxes };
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

  it('takes the name again once 24 hours passed since it was built, while the build is still stored', async () => {
    const { service, built, stored } = building();
    const first = await service.request(order(), NOW);
    await built(first.id);

    await expect(
      service.request(order(), later(60_000 + BASE_NAME_REUSE_MS - 1)),
    ).rejects.toThrow(BaseAlreadyBuiltError);
    expect(stored.has(first.id)).toBe(true);
    await expect(
      service.request(order(), later(60_000 + BASE_NAME_REUSE_MS)),
    ).resolves.toMatchObject({ name: 'base-v1', state: 'building' });
  });

  it('refuses a name of an archive and a base that starts from itself', async () => {
    const { service } = building();

    await expect(
      service.request(order({ name: 'spotlight-base' }), NOW),
    ).rejects.toThrow(InvalidBaseBuildError);
    await expect(
      service.request({ ...order(), from: 'base-v1' }, NOW),
    ).rejects.toThrow(InvalidBaseBuildError);
  });

  it('ends only a timed-out build of the same name in the same store when ordering', async () => {
    const { service, stored } = building();
    const first = await service.request(order(), NOW);

    await service.request(order({ name: 'base-v2' }), later(16 * 60_000));

    expect(stored.get(first.id)?.base?.state).toBe('building');

    await service.request(order(), later(16 * 60_000));

    expect(stored.get(first.id)?.base?.state).toBe('failed');
  });

  it('orders anyway when another writer changed the timed-out build first', async () => {
    const { service, sandboxes } = building();
    const first = await service.request(order(), NOW);
    sandboxes.save.mockRejectedValue(new SandboxVersionConflictError(first.id));

    await expect(
      service.request(order(), later(16 * 60_000)),
    ).resolves.toMatchObject({ name: 'base-v1', state: 'building' });
  });

  it('orders nothing when the timed-out build cannot be ended', async () => {
    const { service, stored, sandboxes } = building();
    await service.request(order(), NOW);
    sandboxes.save.mockRejectedValue(new Error('down'));

    await expect(service.request(order(), later(16 * 60_000))).rejects.toThrow(
      'down',
    );
    expect(stored.size).toBe(1);
  });

  it('finds no build to report on once its sandbox is removed meanwhile', async () => {
    const { service, place, stored, sandboxes } = building();
    const { id } = await service.request(order(), NOW);
    await place(id);
    sandboxes.save.mockImplementationOnce(async () => {
      stored.delete(id);
      throw new SandboxVersionConflictError(id);
    });

    await expect(
      service.report(
        id,
        POOL,
        HOST.value,
        { outcome: 'built', error: null, timings: {} },
        later(60_000),
      ),
    ).resolves.toBeNull();
  });

  it('still finds a build, and holds its name, once its host lost the drained sandbox', async () => {
    const { service, built, stored, sandboxes } = building();
    const first = await service.request(order(), NOW);
    await built(first.id);
    const drained = stored.get(first.id);

    if (!drained) {
      throw new Error('the build was not stored');
    }

    await sandboxes.save(drained.lost(later(2 * 60_000)));

    expect(stored.get(first.id)?.current).toBe('gone');
    await expect(
      service.find(first.id, POOL, later(3 * 60_000)),
    ).resolves.toMatchObject({ state: 'built' });
    await expect(service.request(order(), later(3 * 60_000))).rejects.toThrow(
      BaseAlreadyBuiltError,
    );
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
      repositories: ['acme/widgets'],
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
