import type { SearchId } from '@replays/domain/value-objects/search-id.vo';
import type { SearchObjective } from '@replays/domain/value-objects/search-objective';
import type { SearchPick } from '@replays/domain/value-objects/search-pick';
import type { SearchState } from '@replays/domain/value-objects/search-state';
import type { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';

/**
 * A read of a search of a station, as its pick reads: enough to tell which pick that
 * waited for another config pull request is made again, without its
 * iterations (R11-P1-105).
 */
export interface StationSearchView {
  readonly searchId: SearchId;
  readonly stationId: StationId;
  // The code of the pattern it aims at; null for one that aims at none.
  readonly pattern: string | null;
  readonly objective: SearchObjective;
  readonly state: SearchState;
  readonly pick: SearchPick | null;
  readonly startedAt: Date;
  readonly endedAt: Date | null;
}
