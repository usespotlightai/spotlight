import { SetPlatformPoolHandler } from '@runners/application/commands/handlers/set-platform-pool.handler';
import { SetPlatformPoolCommand } from '@runners/application/commands/platform-pool.commands';
import type { PlatformPools } from '@runners/application/services/platform-pools.service';
import { RunnerPoolVersionConflictError } from '@runners/domain/exceptions/runner-pool-version-conflict.error';
import { MaxRuns } from '@runners/domain/value-objects/max-runs.vo';
import { TranslatedDomainError } from '@shared-kernel/application/errors/translated-domain-error';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { describe, expect, it, vi } from 'vitest';

const platformPools = () => ({
  set: vi.fn(async () => ({
    outcome: 'disabled' as const,
    allowsSecrets: true,
    allowsReviewWork: false,
    maxRuns: null,
  })),
});

describe('SetPlatformPoolHandler', () => {
  it('sets the platform pool of the workspace in one change and says how it stands', async () => {
    const pools = platformPools();

    await expect(
      new SetPlatformPoolHandler(partial<PlatformPools>(pools)).execute(
        new SetPlatformPoolCommand('ws_1', {
          enabled: false,
          allowsSecrets: true,
        }),
      ),
    ).resolves.toEqual({
      outcome: 'disabled',
      allowsSecrets: true,
      allowsReviewWork: false,
      maxRuns: null,
    });
    expect(pools.set).toHaveBeenCalledWith(WorkspaceId.of('ws_1'), {
      enabled: false,
      allowsSecrets: true,
    });
  });

  it('limits the runs of the pool, removes the limit with null, and refuses a limit that is no whole number from 1', async () => {
    const pools = platformPools();
    const handler = new SetPlatformPoolHandler(partial<PlatformPools>(pools));

    await handler.execute(new SetPlatformPoolCommand('ws_1', { maxRuns: 5 }));
    await handler.execute(
      new SetPlatformPoolCommand('ws_1', { maxRuns: null }),
    );

    expect(pools.set).toHaveBeenNthCalledWith(1, WorkspaceId.of('ws_1'), {
      maxRuns: MaxRuns.of(5),
    });
    expect(pools.set).toHaveBeenNthCalledWith(2, WorkspaceId.of('ws_1'), {
      maxRuns: null,
    });
    await expect(
      handler.execute(new SetPlatformPoolCommand('ws_1', { maxRuns: 0 })),
    ).rejects.toBeInstanceOf(TranslatedDomainError);
    expect(pools.set).toHaveBeenCalledTimes(2);
  });

  it('gives a lost race to the caller as a refusal', async () => {
    const pools = platformPools();
    pools.set.mockRejectedValue(new RunnerPoolVersionConflictError('pool_1'));

    await expect(
      new SetPlatformPoolHandler(partial<PlatformPools>(pools)).execute(
        new SetPlatformPoolCommand('ws_1', { enabled: false }),
      ),
    ).rejects.toBeInstanceOf(TranslatedDomainError);
  });
});
