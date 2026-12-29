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

export interface CausesStuckNotice {
  readonly workspaceId: WorkspaceId;
  readonly teamId: TeamId;
}

// GitHub refused Spotlight another repository of the team at refusedAt, the latest of them, so it cannot read whether a send-back came of the base moving.
export interface CausesUnreadableNotice extends CausesStuckNotice {
  readonly refusedAt: Date;
}

export interface GroupingNoticesPort {
  held(notice: GroupingHeldNotice): Promise<void>;
  // One notice a team, resolved once Spotlight reads every repository again, and raised again when GitHub refuses one after that. A person may resolve it too: then it is raised again when GitHub refuses another.
  causesUnreadable(notice: CausesUnreadableNotice): Promise<void>;
  // Null when nothing was refused: it settles a notice raised before refusals were remembered, and leaves one that a person reopened after the last refusal had ended.
  causesReadable(teamId: TeamId, at: Date | null): Promise<void>;
  // One notice a team while send-backs stay unread because something stored for them cannot be read, resolved once they read.
  causesStuck(notice: CausesStuckNotice): Promise<void>;
  causesUnstuck(teamId: TeamId): Promise<void>;
}
