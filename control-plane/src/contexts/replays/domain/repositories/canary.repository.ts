import type { Canary } from '@replays/domain/aggregates/canary.aggregate';
import type { CanaryId } from '@replays/domain/value-objects/canary-id.vo';
import type { ConfigPullRequestId } from '@replays/domain/value-objects/config-pull-request-id.vo';
import type { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import type { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import type { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';

export interface CanaryRepository {
  find(id: CanaryId): Promise<Canary | null>;

  running(): Promise<readonly Canary[]>;

  runningAt(stationId: StationId): Promise<Canary | null>;

  // Newest first.
  ofPullRequest(id: ConfigPullRequestId): Promise<readonly Canary[]>;

  // Newest first.
  ofLineStartedSince(lineId: LineId, since: Date): Promise<readonly Canary[]>;

  // Newest first; all of them without a limit.
  ofTeam(teamId: TeamId, limit: number | null): Promise<readonly Canary[]>;

  // Throws CanaryRunningError when the station already runs one.
  add(canary: Canary): Promise<void>;

  save(canary: Canary): Promise<void>;
}
