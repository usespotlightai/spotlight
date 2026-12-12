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

// GitHub refuses Spotlight the team's repositories, so it cannot read whether a send-back came of the base moving.
export interface CausesUnreadableNotice {
  readonly workspaceId: WorkspaceId;
  readonly teamId: TeamId;
}

export interface GroupingNoticesPort {
  held(notice: GroupingHeldNotice): Promise<void>;
  // One notice a team, resolved once GitHub answers again.
  causesUnreadable(notice: CausesUnreadableNotice): Promise<void>;
  causesReadable(teamId: TeamId): Promise<void>;
  // One notice a team while send-backs stay unread because something stored for them cannot be read, resolved once they read.
  causesStuck(notice: CausesUnreadableNotice): Promise<void>;
  causesUnstuck(teamId: TeamId): Promise<void>;
}
