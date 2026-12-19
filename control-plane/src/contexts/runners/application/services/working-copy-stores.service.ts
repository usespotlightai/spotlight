import type { KeptWorkingCopyStoreContract } from '@runners/application/contracts/working-copy-store.contract';
import { keptWorkingCopyStoreContract } from '@runners/application/mappers/working-copy-store.mapper';
import type { WorkingCopyStoresPort } from '@runners/application/ports/working-copy-stores.port';
import type { RunnerPoolRepository } from '@runners/domain/repositories/runner-pool.repository';
import type { RunnerTrustRepository } from '@runners/domain/repositories/runner-trust.repository';
import type { RunnerRepository } from '@runners/domain/repositories/runner.repository';
import type { SandboxRepository } from '@runners/domain/repositories/sandbox.repository';
import type { WorkspaceRunnersRepository } from '@runners/domain/repositories/workspace-runners.repository';
import { storesKeptBy } from '@runners/domain/services/stores-kept';
import type { CredentialSource } from '@runners/domain/value-objects/credential-source.vo';
import type { RunnerId } from '@shared-kernel/domain/value-objects/runner-id.vo';
import type { SandboxId } from '@shared-kernel/domain/value-objects/sandbox-id.vo';
import type { WorkingCopyStoreName } from '@shared-kernel/domain/value-objects/working-copy-names.vo';
import { WorkingCopyRequirement } from '@shared-kernel/domain/value-objects/working-copy-requirement.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

export class WorkingCopyStores implements WorkingCopyStoresPort {
  constructor(
    private readonly runners: RunnerRepository,
    private readonly sandboxes: SandboxRepository,
    private readonly pools: RunnerPoolRepository,
    private readonly trusts: RunnerTrustRepository,
    private readonly declared: WorkspaceRunnersRepository,
  ) {}

  async ofWorkspace(workspaceId: WorkspaceId): Promise<WorkingCopyRequirement> {
    const declared = await this.declared.ofWorkspace(workspaceId);

    return declared?.defaultWorkingCopies ?? WorkingCopyRequirement.spotlight();
  }

  async keptIn(
    workspaceId: WorkspaceId,
  ): Promise<readonly WorkingCopyStoreName[]> {
    const [pools, trusts] = await Promise.all([
      this.pools.ownedIn(workspaceId),
      this.trusts.inWorkspace(workspaceId),
    ]);

    return storesKeptBy([...pools, ...trusts]);
  }

  async ofRunner(
    runnerId: RunnerId,
  ): Promise<KeptWorkingCopyStoreContract | null> {
    const runner = await this.runners.find(runnerId);

    return runner ? this.of(runner.source) : null;
  }

  async ofSandbox(
    sandboxId: SandboxId,
  ): Promise<KeptWorkingCopyStoreContract | null> {
    const sandbox = await this.sandboxes.find(sandboxId);

    return sandbox ? this.of(sandbox.source) : null;
  }

  private async of(
    source: CredentialSource | null,
  ): Promise<KeptWorkingCopyStoreContract | null> {
    const pool = source?.poolId ? await this.pools.find(source.poolId) : null;
    const trust = source?.trustId
      ? await this.trusts.find(source.trustId)
      : null;
    const holder = pool ?? trust;

    return holder && !holder.isDeleted
      ? keptWorkingCopyStoreContract(holder.workingCopies)
      : null;
  }
}
