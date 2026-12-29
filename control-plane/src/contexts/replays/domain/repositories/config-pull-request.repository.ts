import type { ConfigPullRequest } from '@replays/domain/aggregates/config-pull-request.aggregate';
import type { CandidateId } from '@replays/domain/value-objects/candidate-id.vo';
import type { ConfigPullRequestId } from '@replays/domain/value-objects/config-pull-request-id.vo';
import type { ConfigPullRequestState } from '@replays/domain/value-objects/config-pull-request-state';
import type { SearchId } from '@replays/domain/value-objects/search-id.vo';
import type { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import type { Repository } from '@shared-kernel/domain/value-objects/repository.vo';
import type { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import type { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

export interface HostPullRequestKey {
  readonly hostId: number | null;
  readonly repository: string;
  readonly number: number;
}

/** Which one it is and not what it holds, so that one that cannot be read holds up no other. */
export interface ConfigPullRequestPlace {
  readonly id: ConfigPullRequestId;
  readonly workspaceId: WorkspaceId;
}

export interface ConfigPullRequestRepository {
  find(id: ConfigPullRequestId): Promise<ConfigPullRequest | null>;

  forCandidate(
    searchId: SearchId,
    candidateId: CandidateId,
  ): Promise<ConfigPullRequest | null>;

  // The pull request that reverts a pick, if Spotlight proposed one.
  revertOf(id: ConfigPullRequestId): Promise<ConfigPullRequest | null>;

  // The reverts Spotlight proposed at a station.
  revertsAt(stationId: StationId): Promise<readonly ConfigPullRequest[]>;

  ofSearch(searchId: SearchId): Promise<readonly ConfigPullRequest[]>;

  findMany(
    ids: readonly ConfigPullRequestId[],
  ): Promise<readonly ConfigPullRequest[]>;

  ofTeam(teamId: TeamId): Promise<readonly ConfigPullRequest[]>;

  openAtStation(stationId: StationId): Promise<boolean>;

  // The station's open config pull request; one at most is open.
  openOfStation(stationId: StationId): Promise<ConfigPullRequest | null>;

  openRaisesAt(stationId: StationId): Promise<readonly ConfigPullRequest[]>;

  // Every open pull request raising a ceiling at any station of the line.
  openRaisesOnLine(lineId: LineId): Promise<readonly ConfigPullRequest[]>;

  // Every pull request raising a ceiling of the station, oldest first.
  raisesAt(stationId: StationId): Promise<readonly ConfigPullRequest[]>;

  fromHost(
    workspaceId: WorkspaceId,
    pullRequest: HostPullRequestKey,
  ): Promise<ConfigPullRequest | null>;

  openedOnLine(lineId: LineId): Promise<readonly ConfigPullRequest[]>;

  // Picks waiting for the file of their station to change, on a line or in a repository.
  blockedOnLine(lineId: LineId): Promise<readonly ConfigPullRequest[]>;

  blockedIn(
    workspaceId: WorkspaceId,
    repository: string,
  ): Promise<readonly ConfigPullRequest[]>;

  // Merged at the station and not undone.
  mergedAt(stationId: StationId): Promise<readonly ConfigPullRequest[]>;

  // The files that merged ones made for the station in the repository, also those of one that is undone.
  madeFilesAt(
    stationId: StationId,
    repository: Repository,
  ): Promise<readonly string[]>;

  // Merged since a moment and not undone.
  mergedOnLine(
    lineId: LineId,
    since: Date,
  ): Promise<readonly ConfigPullRequest[]>;

  // Merged since a moment, not undone, and not yet seen live at the station.
  mergedNotTaken(since: Date): Promise<readonly ConfigPullRequestPlace[]>;

  dueForCheck(
    checkedBefore: Date,
    limit: number,
    except: readonly ConfigPullRequestId[],
  ): Promise<readonly ConfigPullRequestPlace[]>;

  due(
    state: Extract<ConfigPullRequestState, 'opening' | 'blocked' | 'closing'>,
    now: Date,
  ): Promise<readonly ConfigPullRequest[]>;

  add(pullRequest: ConfigPullRequest): Promise<void>;

  save(pullRequest: ConfigPullRequest): Promise<void>;
}
