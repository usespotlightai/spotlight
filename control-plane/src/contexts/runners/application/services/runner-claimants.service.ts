import type { PlatformSetup } from '@runners/application/ports/platform-setup.port';
import type {
  RunnerSource,
  RegisteredClaimant,
  RunnerClaimant,
  RunnerClaimantsPort,
} from '@runners/application/ports/runner-claimants.port';
import type { Runner } from '@runners/domain/aggregates/runner.aggregate';
import type { RunnerPoolRepository } from '@runners/domain/repositories/runner-pool.repository';
import type { RunnerTrustRepository } from '@runners/domain/repositories/runner-trust.repository';
import type { RunnerRepository } from '@runners/domain/repositories/runner.repository';
import { runnerMayUseSecrets } from '@runners/domain/services/runner-secrets';
import type { RunnerId } from '@shared-kernel/domain/value-objects/runner-id.vo';
import type { WorkingCopyStoreName } from '@shared-kernel/domain/value-objects/working-copy-names.vo';

export const claimantOf = (
  runner: Runner | null,
  at: Date,
): RunnerClaimant | null =>
  runner?.isAlive(at)
    ? {
        workspaceId: runner.workspaceId,
        harnesses: runner.harnesses,
        claims: runner.claimsAt(at),
      }
    : null;

export class RunnerClaimants implements RunnerClaimantsPort {
  constructor(
    private readonly runners: RunnerRepository,
    private readonly pools: RunnerPoolRepository,
    private readonly trusts: RunnerTrustRepository,
    private readonly setup: Pick<PlatformSetup, 'platformPoolSet'>,
  ) {}

  async claimantOf(
    runnerId: RunnerId,
    at: Date,
  ): Promise<RunnerClaimant | null> {
    return claimantOf(await this.runners.find(runnerId), at);
  }

  async registeredClaimantOf(
    runnerId: RunnerId,
    at: Date,
  ): Promise<RegisteredClaimant | null> {
    const runner = await this.runners.find(runnerId);
    const claimant = claimantOf(runner, at);

    if (!runner || !claimant) {
      return null;
    }

    const came = await this.cameThrough(runner);

    return {
      ...claimant,
      offer: runner.offer.keeping(came?.keeps ?? null),
      source: came?.source ?? null,
    };
  }

  async mayUseSecrets(runnerId: RunnerId): Promise<boolean> {
    const runner = await this.runners.find(runnerId);

    if (!runner) {
      return false;
    }

    const { poolId } = runner.source;
    const pool = poolId ? await this.pools.find(poolId) : null;

    return runnerMayUseSecrets({
      runner,
      pool,
      platformPoolSet: this.setup.platformPoolSet,
    });
  }

  // A run keeps this key once the runner claims it, so the key is read now and not later.
  private async cameThrough(runner: Runner): Promise<{
    readonly source: RunnerSource;
    readonly keeps: WorkingCopyStoreName | null;
  } | null> {
    const { poolId, trustId } = runner.source;

    if (poolId) {
      const pool = await this.pools.find(poolId);

      return pool
        ? {
            source: {
              kind: 'pool',
              key: pool.key.value,
              platform: runner.isPlatform,
            },
            keeps: pool.keeps,
          }
        : null;
    }

    const trust = trustId ? await this.trusts.find(trustId) : null;

    return trust
      ? {
          source: { kind: 'trust', key: trust.key.value, platform: false },
          keeps: trust.keeps,
        }
      : null;
  }
}
