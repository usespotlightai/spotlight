import type { Search } from '@replays/domain/aggregates/search.aggregate';
import type { ReplaySetId } from '@replays/domain/value-objects/replay-set-id.vo';
import type { SearchId } from '@replays/domain/value-objects/search-id.vo';
import type { StationSearchRead } from '@replays/domain/value-objects/station-search-read';
import type { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import type { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import type { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import type { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';

export type SearchScope =
  | { readonly teamId: TeamId }
  | { readonly lineId: LineId }
  | { readonly stationId: StationId }
  | { readonly setId: ReplaySetId };

export interface SearchRepository {
  find(id: SearchId): Promise<Search | null>;

  locked(id: SearchId): Promise<Search | null>;

  findMany(ids: readonly SearchId[]): Promise<readonly Search[]>;

  ofLineStartedSince(lineId: LineId, since: Date): Promise<readonly Search[]>;

  ranAs(run: RunId): Promise<Search | null>;

  activeAtStation(stationId: StationId): Promise<Search | null>;

  activeOfTeam(teamId: TeamId): Promise<readonly Search[]>;

  // Searches that still run replays, so what stops a search stops them: those not ended, also while they wait for gate tasks, and those that finished and gate again.
  runningReplays(scope: SearchScope): Promise<readonly Search[]>;

  // Searches with a replay that has not ended, whatever became of the search: also those that hold no station, as they wait for gate tasks or finished and gate again, and those that stopped.
  awaitingReplaysOfTeam(teamId: TeamId): Promise<readonly Search[]>;

  newestAtStation(stationId: StationId): Promise<Search | null>;

  activeOfSet(setId: ReplaySetId): Promise<Search | null>;

  ofStation(stationId: StationId): Promise<readonly Search[]>;

  // Searches that wait for their gate tasks, which hold no station, before or after they finished.
  waiting(): Promise<readonly Search[]>;

  // Finished pattern searches that declined their candidates as not proven, before gate (a) told an undecided gate from a failed one.
  unprovenDeclines(): Promise<readonly Search[]>;

  // The picks that wait for another config pull request (R11-P1-104), those ended as superseded before R11-P1-105, and those made again whose config pull request is to open: at every station, and at one.
  repickCandidates(): Promise<readonly StationSearchRead[]>;

  repickCandidatesAt(
    stationId: StationId,
  ): Promise<readonly StationSearchRead[]>;

  // Every search of a station, without its iterations.
  picksAtStation(stationId: StationId): Promise<readonly StationSearchRead[]>;

  ofTeam(teamId: TeamId): Promise<readonly Search[]>;

  // Also those that ended after that moment while their agent run or a run of their replays still goes on; for the latter, the end of a reopened gate counts too.
  advancing(endedAfter: Date): Promise<readonly Search[]>;

  add(search: Search): Promise<void>;

  save(search: Search): Promise<void>;
}
