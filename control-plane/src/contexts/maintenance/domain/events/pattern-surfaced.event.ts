import type { PatternId } from '@maintenance/domain/value-objects/pattern-id.vo';
import type { PatternType } from '@maintenance/domain/value-objects/pattern-type';
import type { DomainEvent } from '@shared-kernel/domain/events/domain-event';
import type { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import type { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

export class PatternSurfaced implements DomainEvent {
  readonly kind = 'correction-pattern.surfaced';

  constructor(
    readonly patternId: PatternId,
    readonly workspaceId: WorkspaceId,
    readonly teamId: TeamId,
    readonly lineId: LineId,
    readonly summary: string,
    readonly type: PatternType,
    readonly corrections: number,
    readonly tasks: number,
  ) {}
}
