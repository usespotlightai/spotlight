import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

export const HARNESS_MODELS = Symbol('REPLAYS_HARNESS_MODELS');

export interface HarnessModelsPort {
  // The models the workspace's runners report they can run on this harness, as Runners reads them; none when no runner reports it.
  of(workspaceId: WorkspaceId, harness: string): Promise<readonly string[]>;
}
