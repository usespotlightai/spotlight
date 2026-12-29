import type { HarnessId } from '@shared-kernel/domain/value-objects/harness-id.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

export const HARNESSES = Symbol('HARNESSES');

export interface HarnessesPort {
  // Every harness that Spotlight can run.
  known(): readonly HarnessId[];

  // Those that a runner of the workspace can start now, the default harness first. None until it has a runner.
  usableIn(workspaceId: WorkspaceId): Promise<readonly HarnessId[]>;
}
