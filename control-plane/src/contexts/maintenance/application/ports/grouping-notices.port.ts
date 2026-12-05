import type { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

export const GROUPING_NOTICES = Symbol('GROUPING_NOTICES');

// The team spent its monthly cap for grouping corrections: what waits, and until when.
export interface GroupingHeldNotice {
  readonly workspaceId: WorkspaceId;
  readonly teamId: TeamId;
  readonly month: string;
  readonly spentUsd: number;
  readonly capUsd: number;
  readonly lines: number;
  readonly until: Date;
}

export interface GroupingNoticesPort {
  held(notice: GroupingHeldNotice): Promise<void>;
}
