import type { RunnerPool } from '@runners/domain/aggregates/runner-pool.aggregate';
import type { RunnerTrust } from '@runners/domain/aggregates/runner-trust.aggregate';
import type { RunnerPoolRepository } from '@runners/domain/repositories/runner-pool.repository';
import type { RunnerTrustRepository } from '@runners/domain/repositories/runner-trust.repository';
import { storeKeptFor } from '@runners/domain/services/stores-kept';
import type { CredentialSource } from '@runners/domain/value-objects/credential-source.vo';
import type { WorkingCopyStore } from '@runners/domain/value-objects/working-copy-store.vo';

// Loads the pool or trust a host came in through, for the store its new sandbox opens a working copy with, and to tell whether a person deleted it.
export class SourceWorkingCopies {
  constructor(
    private readonly pools: Pick<RunnerPoolRepository, 'find'>,
    private readonly trusts: Pick<RunnerTrustRepository, 'find'>,
  ) {}

  async of(source: CredentialSource | null): Promise<WorkingCopyStore | null> {
    const { pool, trust } = await this.loaded(source);

    return storeKeptFor(pool, trust);
  }

  async exists(source: CredentialSource | null): Promise<boolean> {
    const { pool, trust } = await this.loaded(source);

    return pool !== null || trust !== null;
  }

  private async loaded(source: CredentialSource | null): Promise<{
    pool: RunnerPool | null;
    trust: RunnerTrust | null;
  }> {
    return {
      pool: source?.poolId ? await this.pools.find(source.poolId) : null,
      trust: source?.trustId ? await this.trusts.find(source.trustId) : null,
    };
  }
}
