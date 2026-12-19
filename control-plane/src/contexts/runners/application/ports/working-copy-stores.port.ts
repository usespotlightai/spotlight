import type { WorkingCopyStoreContract } from '@runners/application/contracts/working-copy-store.contract';
import type { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import type { RunnerId } from '@shared-kernel/domain/value-objects/runner-id.vo';
import type { SandboxId } from '@shared-kernel/domain/value-objects/sandbox-id.vo';
import type { WorkingCopyStoreName } from '@shared-kernel/domain/value-objects/working-copy-names.vo';
import type { WorkingCopyRequirement } from '@shared-kernel/domain/value-objects/working-copy-requirement.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

export const WORKING_COPY_STORES = Symbol('WORKING_COPY_STORES');

// Where the working copy of a run or a sandbox is kept, and the base it was opened from, as Spotlight told its host,
// never as the runner says. Null when Spotlight keeps it as archives, or when the run or sandbox is not known.
export interface WorkingCopyStoresPort {
  ofRun(
    runId: RunId,
    runnerId: RunnerId,
  ): Promise<WorkingCopyStoreContract | null>;

  ofSandbox(sandboxId: SandboxId): Promise<WorkingCopyStoreContract | null>;

  ofWorkspace(workspaceId: WorkspaceId): Promise<WorkingCopyRequirement>;

  keptIn(workspaceId: WorkspaceId): Promise<readonly WorkingCopyStoreName[]>;
}
