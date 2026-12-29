import { WarmSandboxes } from '@runners/application/services/warm-sandboxes.service';
import { aHost } from '@runners/domain/aggregates/runner-pool.fake-spec';
import {
  storedSandboxes,
  tokenHashOf,
} from '@runners/domain/aggregates/sandbox.fake-spec';
import { HostId } from '@runners/domain/value-objects/host-id.vo';
import type { LoggerPort } from '@shared-kernel/application/ports/logger.port';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { RunnerOffer } from '@shared-kernel/domain/value-objects/runner-offer.vo';
import { describe, expect, it, vi } from 'vitest';

const NOW = new Date('2026-11-08T12:00:00.000Z');

const later = (ms: number): Date => new Date(NOW.getTime() + ms);

const HOST = HostId.of('01J8ZQ4Y7N3K5V2W9X6RTBHCDE');

const ORDER = {
  workspaceId: 'ws_1',
  lineId: 'line_1',
  placement: {
    labelGroups: [['gpu']],
    image: null,
    workingCopies: { kind: 'spotlight' as const },
  },
  checkouts: [{ path: 'widgets', setup: 'npm ci' }],
  fingerprint: 'fingerprint_1',
};

const keeping = () => {
  const { stored, sandboxes } = storedSandboxes();
  let next = 0;
  const logger = partial<LoggerPort>({ info: vi.fn() });
  const service = new WarmSandboxes(
    sandboxes,
    { generate: () => `sandbox_w${++next}` },
    logger,
  );
  const place = async (id: string) => {
    const found = stored.get(id);

    if (found) {
      await sandboxes.save(
        found.placeWarmOn(
          aHost({ id: HOST, at: NOW }),
          RunnerOffer.of(['gpu']),
          tokenHashOf(id),
          null,
          NOW,
        ),
      );
    }
  };

  return { stored, sandboxes, service, place, logger };
};

describe('WarmSandboxes', () => {
  it('requests a warm sandbox for a line on no host, and lists it as kept with its fingerprint', async () => {
    const { stored, service } = keeping();

    await service.request(ORDER, NOW);

    expect(stored.get('sandbox_w1')?.isRequested).toBe(true);
    expect(stored.get('sandbox_w1')?.warm?.checkouts).toEqual(ORDER.checkouts);
    expect(await service.kept()).toEqual([
      {
        id: 'sandbox_w1',
        workspaceId: 'ws_1',
        lineId: 'line_1',
        fingerprint: 'fingerprint_1',
        placed: false,
      },
    ]);
  });

  it('removes a retired warm sandbox no host started, and drains one on a host', async () => {
    const { stored, service, place, logger } = keeping();
    await service.request(ORDER, NOW);
    await service.request(ORDER, NOW);
    await place('sandbox_w2');

    await service.retire('sandbox_w1');
    await service.retire('sandbox_w2');

    expect(stored.has('sandbox_w1')).toBe(false);
    expect(stored.get('sandbox_w2')?.current).toBe('draining');
    expect(await service.kept()).toEqual([]);
    expect(logger.info).toHaveBeenLastCalledWith(
      { sandboxId: 'sandbox_w2', hostId: HOST.value },
      'Draining a warm sandbox its line no longer needs',
    );
  });

  it('retires nothing for a warm sandbox that is removed already', async () => {
    const { service, logger } = keeping();

    await expect(service.retire('sandbox_w1')).resolves.toBeUndefined();
    expect(logger.info).not.toHaveBeenCalled();
  });

  it('drains a retired warm sandbox a host placed while it was being removed', async () => {
    const { stored, sandboxes, service, place } = keeping();
    await service.request(ORDER, NOW);
    const requested = stored.get('sandbox_w1');
    await place('sandbox_w1');
    const placed = stored.get('sandbox_w1');
    vi.mocked(sandboxes.find)
      .mockResolvedValueOnce(requested ?? null)
      .mockResolvedValueOnce(placed ?? null);

    await service.retire('sandbox_w1');

    expect(stored.get('sandbox_w1')?.current).toBe('draining');
  });

  it('removes a retired warm sandbox that a retry finds back on no host', async () => {
    const { stored, sandboxes, service, place } = keeping();
    await service.request(ORDER, NOW);
    const requested = stored.get('sandbox_w1');
    await place('sandbox_w1');
    const placed = stored.get('sandbox_w1');
    if (requested) {
      stored.set('sandbox_w1', requested);
    }
    vi.mocked(sandboxes.find)
      .mockResolvedValueOnce(placed ?? null)
      .mockResolvedValueOnce(requested ?? null);

    await service.retire('sandbox_w1');

    expect(stored.has('sandbox_w1')).toBe(false);
  });

  it('names the line and the setup of each warm sandbox that was lost before a run adopted it, and not one that it drained or that no host started', async () => {
    const { stored, sandboxes, service, place } = keeping();
    await service.request(ORDER, NOW);
    await service.request({ ...ORDER, lineId: 'line_2' }, NOW);
    await service.request({ ...ORDER, lineId: 'line_3' }, NOW);
    await place('sandbox_w1');
    await place('sandbox_w2');
    const lost = stored.get('sandbox_w1');
    if (lost) {
      await sandboxes.save(lost.droppedBy(HOST, later(1_000)));
    }
    await service.retire('sandbox_w2');
    const drained = stored.get('sandbox_w2');
    if (drained) {
      await sandboxes.save(drained.lost(later(2_000)));
    }

    const neverStarted = stored.get('sandbox_w3');
    if (neverStarted) {
      await sandboxes.save(neverStarted.lost(later(2_000)));
    }

    expect(await service.lostSince(NOW)).toEqual([
      { lineId: 'line_1', fingerprint: 'fingerprint_1' },
    ]);
    expect(await service.lostSince(later(5_000))).toEqual([]);
  });
});
