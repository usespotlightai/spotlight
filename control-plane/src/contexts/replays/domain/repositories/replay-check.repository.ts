import type { ReplayCheck } from '@replays/domain/aggregates/replay-check.aggregate';
import type { CheckedChange } from '@replays/domain/value-objects/checked-change.vo';
import type { ReplayCheckId } from '@replays/domain/value-objects/replay-check-id.vo';
import type { ReplayId } from '@replays/domain/value-objects/replay-id.vo';
import type { ReplaySetId } from '@replays/domain/value-objects/replay-set-id.vo';
import type { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import type { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';

export interface ReplayCheckRepository {
  find(id: ReplayCheckId): Promise<ReplayCheck | null>;

  locked(id: ReplayCheckId): Promise<ReplayCheck | null>;

  ofChange(
    stationId: StationId,
    change: CheckedChange,
  ): Promise<readonly ReplayCheck[]>;

  ofPullRequest(
    stationId: StationId,
    pullRequest: number,
  ): Promise<readonly ReplayCheck[]>;

  awaitingBaseline(): Promise<readonly ReplayCheck[]>;

  awaitingBaselineOfSet(setId: ReplaySetId): Promise<readonly ReplayCheck[]>;

  ofTeam(teamId: TeamId): Promise<readonly ReplayCheck[]>;

  dispatchingAtStation(stationId: StationId): Promise<readonly ReplayCheck[]>;

  ofSet(setId: ReplaySetId): Promise<readonly ReplayCheck[]>;

  // The check of the set whose own replay this is.
  ofReplay(setId: ReplaySetId, replayId: ReplayId): Promise<ReplayCheck | null>;

  add(check: ReplayCheck): Promise<void>;

  save(check: ReplayCheck): Promise<void>;
}
