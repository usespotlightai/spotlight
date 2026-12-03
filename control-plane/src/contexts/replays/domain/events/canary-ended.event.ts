import type { CanaryId } from '@replays/domain/value-objects/canary-id.vo';
import type {
  CanaryEnding,
  CanaryPass,
  CanaryState,
} from '@replays/domain/value-objects/canary-state';
import type { ConfigPullRequestId } from '@replays/domain/value-objects/config-pull-request-id.vo';
import type { StationFingerprint } from '@replays/domain/value-objects/station-fingerprint.vo';
import type { DomainEvent } from '@shared-kernel/domain/events/domain-event';
import type { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import type { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import type { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

export class CanaryEnded implements DomainEvent {
  readonly kind = 'canary.ended';

  constructor(
    readonly canaryId: CanaryId,
    readonly workspaceId: WorkspaceId,
    readonly teamId: TeamId,
    readonly lineId: LineId,
    readonly stationId: StationId,
    readonly pullRequestId: ConfigPullRequestId,
    readonly state: Exclude<CanaryState, 'running'>,
    readonly because: CanaryEnding,
    readonly onPass: CanaryPass,
    readonly basedOn: StationFingerprint,
    readonly proposing: StationFingerprint,
    readonly at: Date,
  ) {}
}
