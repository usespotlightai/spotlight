import type { SurfacedEvidence } from '@maintenance/domain/events/pattern-surfaced.event';
import type { PatternId } from '@maintenance/domain/value-objects/pattern-id.vo';
import type { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

export const PATTERN_NOTICES = Symbol('PATTERN_NOTICES');

export interface PatternNotice {
  readonly patternId: PatternId;
  readonly workspaceId: WorkspaceId;
  readonly teamId: TeamId;
  readonly summary: string;
  readonly evidence: SurfacedEvidence;
}

// The station search of a pattern ended without a config change: why, and when.
export interface SearchEndNotice {
  readonly patternId: PatternId;
  readonly workspaceId: WorkspaceId;
  readonly teamId: TeamId;
  // The station the search tried to change, when the line still has it.
  readonly stationName: string | null;
  readonly reason: string;
  readonly at: Date;
}

export interface PatternNoticesPort {
  surfaced(notice: PatternNotice): Promise<void>;
  searchEnded(notice: SearchEndNotice): Promise<void>;
  settled(patternId: PatternId, teamId: TeamId): Promise<void>;
}
