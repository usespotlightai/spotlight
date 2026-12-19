import type { RunnerPoolRepository } from '@runners/domain/repositories/runner-pool.repository';
import type { RunnerTrustRepository } from '@runners/domain/repositories/runner-trust.repository';
import type { CredentialSource } from '@runners/domain/value-objects/credential-source.vo';
import type { WorkingCopyStore } from '@runners/domain/value-objects/working-copy-store.vo';

// The store that the pool or trust of a host keeps working copies in now, with its current base.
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
    const holder = pool ?? trust;

    return holder && !holder.isDeleted ? holder.workingCopies : null;
  }
}
