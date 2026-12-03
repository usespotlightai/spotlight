import type { MoneyDto } from '@replays/application/dto/replays.dto';
import type { SearchState } from '@replays/domain/value-objects/search-state';
import type { SearchTrigger } from '@replays/domain/value-objects/search-trigger';

export interface RunningSearchDto {
  readonly searchId: string;
  readonly trigger: SearchTrigger;
  readonly state: SearchState;
  readonly startedAt: string;
  readonly requested: readonly string[];
  readonly spent: MoneyDto;
  readonly ceiling: MoneyDto;
}

export interface RunningReplayCheckDto {
  readonly checkId: string;
  readonly pullRequest: number | null;
  readonly commit: string | null;
  readonly startedAt: string;
}

export interface StationRunningReplaysDto {
  readonly search: RunningSearchDto | null;
  readonly checks: readonly RunningReplayCheckDto[];
}
