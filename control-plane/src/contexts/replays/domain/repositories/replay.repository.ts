import type { Replay } from '@replays/domain/aggregates/replay.aggregate';
import type { ReplayId } from '@replays/domain/value-objects/replay-id.vo';
import type { ReplaySetId } from '@replays/domain/value-objects/replay-set-id.vo';
import type { SearchId } from '@replays/domain/value-objects/search-id.vo';
import type { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import type { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import type { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

export interface ReplayRepository {
  find(id: ReplayId): Promise<Replay | null>;

  findMany(ids: readonly ReplayId[]): Promise<readonly Replay[]>;

  /** As it is once the save in progress ends, and held from others until the transaction ends. */
  locked(id: ReplayId): Promise<Replay | null>;

  /** As `locked`, one after the other in the order of their ids: whoever locks several locks them together, so no two wait for each other. */
  lockedMany(ids: readonly ReplayId[]): Promise<readonly Replay[]>;

  ranAs(run: RunId): Promise<Replay | null>;

  ofSet(setId: ReplaySetId): Promise<readonly Replay[]>;

  /** Replays of the whole set by the then-live config, or growing its calibration, that ended after the moment. */
  liveEndedOfSetAfter(setId: ReplaySetId, at: Date): Promise<readonly Replay[]>;

  healthSamplesOfSets(
    setIds: readonly ReplaySetId[],
    perGroup: number,
  ): Promise<readonly Replay[]>;

  pairingWith(replayId: ReplayId): Promise<readonly ReplayId[]>;

  ofSearch(searchId: SearchId): Promise<readonly Replay[]>;

  teamsDispatching(): Promise<readonly TeamId[]>;

  inProgressOfTeam(teamId: TeamId): Promise<readonly Replay[]>;

  /** The workspace's replays outside a search, of teams other than the one, still dispatching or holding a dispatch slot. */
  outsideSearchesInProgressOfOtherTeams(
    workspaceId: WorkspaceId,
    teamId: TeamId,
  ): Promise<readonly Replay[]>;

  /** The station's replays still dispatching runs. */
  dispatchingAtStation(stationId: StationId): Promise<readonly Replay[]>;

  /** The station's newest calibration outside a search, by hand or to grow one, that ended since the moment. */
  newestCalibrationEndedAtStationSince(
    stationId: StationId,
    since: Date,
  ): Promise<Replay | null>;

  unconfirmed(): Promise<readonly Replay[]>;

  /** The calibrations paused at their ceiling, oldest first. */
  paused(): Promise<readonly Replay[]>;

  /** The calibrations of a station paused at their ceiling, oldest first. */
  pausedAtStation(stationId: StationId): Promise<readonly Replay[]>;

  /** The team's newest replays at other stations that this judge judged, newest first, at most limit of them. */
  newestJudgedElsewhere(
    teamId: TeamId,
    judgedBy: string,
    station: StationId,
    limit: number,
  ): Promise<readonly Replay[]>;

  add(replay: Replay): Promise<void>;

  save(replay: Replay): Promise<void>;
}
