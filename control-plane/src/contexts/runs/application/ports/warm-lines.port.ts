import type { WarmLine } from '@runs/domain/value-objects/warm-line.vo';
import type { TeamAddress } from '@shared-kernel/domain/value-objects/team-address.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

export const WARM_LINES = Symbol('WARM_LINES');

export interface WarmLinesPort {
  keepingWarmSandboxes(): Promise<readonly WarmLine[]>;

  at(workspaceId: WorkspaceId, address: TeamAddress): Promise<WarmLine | null>;
}
