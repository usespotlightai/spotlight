import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

export const CONFIGURATION_AS_CODE = Symbol('CONFIGURATION_AS_CODE');

export interface ConfigurationAsCodePort {
  changedAsCodeIn(workspaceId: WorkspaceId): Promise<boolean>;
}
