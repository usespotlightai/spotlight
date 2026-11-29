import type { SurfacedEvidence } from '@maintenance/domain/events/pattern-surfaced.event';
import type { PatternId } from '@maintenance/domain/value-objects/pattern-id.vo';
import type { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import type { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

export const PATTERN_NOTICES = Symbol('PATTERN_NOTICES');

export interface PatternNotice {
  readonly patternId: PatternId;
  readonly workspaceId: WorkspaceId;
  readonly teamId: TeamId;
  readonly lineId: LineId;
  readonly summary: string;
  readonly evidence: SurfacedEvidence;
}

export interface PatternNoticesPort {
  surfaced(notice: PatternNotice): Promise<void>;
  settled(patternId: PatternId, teamId: TeamId): Promise<void>;
}
