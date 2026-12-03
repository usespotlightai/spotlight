import type { ConfigPullRequestId } from '@replays/domain/value-objects/config-pull-request-id.vo';
import type { StationFingerprint } from '@replays/domain/value-objects/station-fingerprint.vo';
import type { DomainEvent } from '@shared-kernel/domain/events/domain-event';
import type { PullRequestUrl } from '@shared-kernel/domain/value-objects/pull-request-url.vo';
import type { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import type { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

// A merged config pull request was undone: by a revert pull request, or by an apply that brought back the config it was based on (by is then null).
export class ConfigPullRequestReverted implements DomainEvent {
  readonly kind = 'config-pull-request.reverted';

  constructor(
    readonly pullRequestId: ConfigPullRequestId,
    readonly workspaceId: WorkspaceId,
    readonly teamId: TeamId,
    readonly stationId: StationId,
    readonly by: PullRequestUrl | null,
    readonly at: Date,
    readonly basedOn: StationFingerprint,
    readonly proposing: StationFingerprint,
  ) {}
}
