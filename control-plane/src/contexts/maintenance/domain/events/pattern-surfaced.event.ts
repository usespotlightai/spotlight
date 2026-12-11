import type { PatternId } from '@maintenance/domain/value-objects/pattern-id.vo';
import type { PatternType } from '@maintenance/domain/value-objects/pattern-type';
import type { UsageDetector } from '@maintenance/domain/value-objects/usage-detector';
import type { DomainEvent } from '@shared-kernel/domain/events/domain-event';
import type { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import type { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

export type SurfacedEvidence =
  | {
      readonly source: 'corrections';
      readonly corrections: number;
      readonly tasks: number;
    }
  | {
      readonly source: 'usage';
      readonly detector: UsageDetector;
      readonly runs: number;
      readonly tasks: number;
      readonly proposal: string | null;
      readonly headline: string | null;
    };

export class PatternSurfaced implements DomainEvent {
  readonly kind = 'pattern.surfaced';

  constructor(
    readonly patternId: PatternId,
    readonly workspaceId: WorkspaceId,
    readonly teamId: TeamId,
    readonly lineId: LineId,
    readonly summary: string,
    readonly type: PatternType,
    readonly evidence: SurfacedEvidence,
    readonly toTeam: boolean,
    readonly at: Date,
  ) {}
}
