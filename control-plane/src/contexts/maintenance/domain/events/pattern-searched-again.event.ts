import type { PatternId } from '@maintenance/domain/value-objects/pattern-id.vo';
import type { DomainEvent } from '@shared-kernel/domain/events/domain-event';
import type { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import type { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import type { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

// Why Spotlight searches again for a pattern whose last search ended with a verdict: searches now compare on another signal than that one did (by signal mode, 'success' for the station's success), or the pattern showed on many more tasks since.
export type SearchAgain =
  | { readonly kind: 'signal'; readonly from: string; readonly to: string }
  | {
      readonly kind: 'evidence';
      readonly seen: number;
      readonly since: number;
    };

export class PatternSearchedAgain implements DomainEvent {
  readonly kind = 'pattern.searched-again';

  constructor(
    readonly patternId: PatternId,
    readonly workspaceId: WorkspaceId,
    readonly teamId: TeamId,
    readonly lineId: LineId,
    readonly stationId: StationId,
    readonly why: SearchAgain,
    // When the search with the verdict ended.
    readonly endedAt: Date,
    readonly at: Date,
  ) {}
}
