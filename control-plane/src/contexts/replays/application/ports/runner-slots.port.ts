import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

export const RUNNER_SLOTS = Symbol('REPLAYS_RUNNER_SLOTS');

export interface RunnerSlotsPort {
  // How many runs the workspace's hosts that take work now run at once, as Runners reads it; null when none does.
  of(workspaceId: WorkspaceId): Promise<number | null>;
}
