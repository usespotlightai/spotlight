import type { WorkingCopyStoreContract } from '@runners/application/contracts/working-copy-store.contract';
import { workingCopyStoreContract } from '@runners/application/mappers/working-copy-store.mapper';
import type { WorkingCopyStoresPort } from '@runners/application/ports/working-copy-stores.port';
import type { RunnerPoolRepository } from '@runners/domain/repositories/runner-pool.repository';
import type { RunnerTrustRepository } from '@runners/domain/repositories/runner-trust.repository';
import type { SandboxRepository } from '@runners/domain/repositories/sandbox.repository';
import type { WorkspaceRunnersRepository } from '@runners/domain/repositories/workspace-runners.repository';
import { storesKeptBy } from '@runners/domain/services/stores-kept';
import type { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import type { SandboxId } from '@shared-kernel/domain/value-objects/sandbox-id.vo';
import type { WorkingCopyStoreName } from '@shared-kernel/domain/value-objects/working-copy-names.vo';
import { WorkingCopyRequirement } from '@shared-kernel/domain/value-objects/working-copy-requirement.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

export class WorkingCopyStores implements WorkingCopyStoresPort {
  constructor(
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

  // The store and base the sandbox that holds the run opened its working copy with. Null when no placed sandbox holds
  // the run: Spotlight then knows of no store its working copy is in, so it takes no snapshot of it.
  async ofRun(runId: RunId): Promise<WorkingCopyStoreContract | null> {
    const holding = (await this.sandboxes.holdingRun(runId)).find(
      (each) => each.placement !== null,
    );

    return holding ? workingCopyStoreContract(holding.workingCopies) : null;
  }

  // The store and base the sandbox opened its working copy with; null before a host started it.
  async ofSandbox(
    sandboxId: SandboxId,
  ): Promise<WorkingCopyStoreContract | null> {
    const sandbox = await this.sandboxes.find(sandboxId);

    return sandbox ? workingCopyStoreContract(sandbox.workingCopies) : null;
  }
}
