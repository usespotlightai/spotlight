import type { HookCallbackTokens } from '@integrations/application/services/hook-callback-tokens.service';
import {
  clock,
  firingsInMemory,
  NOW,
} from '@integrations/application/services/hook-firings.fake-spec';
import { PurgeHookFirings } from '@integrations/application/services/purge-hook-firings.service';
import type { FinishedFiring } from '@integrations/domain/aggregates/hook-firing.aggregate';
import { HookFiringVersionConflictError } from '@integrations/domain/exceptions/hook-firing-version-conflict.error';
import { HookFiringId } from '@integrations/domain/value-objects/hook-firing-id.vo';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { describe, expect, it, vi } from 'vitest';

const DAY_MS = 86_400_000;

const finished = (id: string, daysAgo: number): FinishedFiring => ({
  id: HookFiringId.of(id),
  version: 3,
  finishedAt: new Date(NOW.getTime() - daysAgo * DAY_MS),
});

const OLD = finished('firing_1', 31);

const setUp = () => {
  const inMemory = firingsInMemory();
  const purgeExpired = vi.fn(async () => 2);

  vi.mocked(inMemory.firings.finishedBefore).mockResolvedValue([OLD]);

  return {
    ...inMemory,
    purgeExpired,
    purging: new PurgeHookFirings(
      inMemory.firings,
      partial<HookCallbackTokens>({ purgeExpired }),
      clock,
    ),
  };
};

describe('PurgeHookFirings', () => {
  it('purges each firing that finished a month ago, without loading it', async () => {
    const { purging, firings } = setUp();

    await expect(purging.purge()).resolves.toBe(1);

    expect(firings.finishedBefore).toHaveBeenCalledWith(
      new Date(NOW.getTime() - 30 * 86_400_000),
      500,
    );
    expect(vi.mocked(firings.remove).mock.calls).toEqual([[OLD]]);
    expect(firings.withId).not.toHaveBeenCalled();
  });

  it('keeps a firing that finished less than a month ago', async () => {
    const { purging, firings } = setUp();
    vi.mocked(firings.finishedBefore).mockResolvedValue([
      finished('firing_2', 29),
      OLD,
    ]);

    await purging.purge();

    expect(vi.mocked(firings.remove).mock.calls).toEqual([[OLD]]);
  });

  it('purges the expired callback tokens too', async () => {
    const { purging, purgeExpired } = setUp();

    await purging.purge();

    expect(purgeExpired).toHaveBeenCalledOnce();
  });

  it('leaves a firing another purge removed first', async () => {
    const { purging, firings } = setUp();
    const next = finished('firing_2', 32);
    vi.mocked(firings.finishedBefore).mockResolvedValue([OLD, next]);
    vi.mocked(firings.remove).mockRejectedValueOnce(
      new HookFiringVersionConflictError('firing_1'),
    );

    await purging.purge();

    expect(firings.remove).toHaveBeenLastCalledWith(next);
  });
});
