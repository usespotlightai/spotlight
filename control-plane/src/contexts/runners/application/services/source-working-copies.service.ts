import type { RunnerPoolRepository } from '@runners/domain/repositories/runner-pool.repository';
import type { RunnerTrustRepository } from '@runners/domain/repositories/runner-trust.repository';
import { storeKeptFor } from '@runners/domain/services/stores-kept';
import type { CredentialSource } from '@runners/domain/value-objects/credential-source.vo';
import type { WorkingCopyStore } from '@runners/domain/value-objects/working-copy-store.vo';

// Loads the pool or trust a host came in through, for the store its new sandbox opens a working copy with.
export class SourceWorkingCopies {
  constructor(
    private readonly pools: RunnerPoolRepository,
    private readonly trusts: RunnerTrustRepository,
  ) {}

  async of(source: CredentialSource | null): Promise<WorkingCopyStore | null> {
    const pool = source?.poolId ? await this.pools.find(source.poolId) : null;
    const trust = source?.trustId
      ? await this.trusts.find(source.trustId)
      : null;

    return storeKeptFor(pool, trust);
  }
}
