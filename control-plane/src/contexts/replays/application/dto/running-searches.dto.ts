import type { ReplayProgressDto } from '@replays/application/dto/replay-checks.dto';
import type { SearchObjective } from '@replays/domain/value-objects/search-objective';

export interface RunningSearchDto {
  readonly searchId: string;
  readonly lineId: string;
  readonly stationId: string;
  readonly state: string;
  readonly trigger: string;
  readonly objective: SearchObjective;
  readonly startedAt: string;
  readonly progress: ReplayProgressDto;
  // A pattern search that waits for new tasks to prove its candidates on: what it waits for.
  readonly waitingFor: string | null;
}

export interface RunningSearchesDto {
  readonly items: readonly RunningSearchDto[];
  // How many replay runs the workspace's replays outside a search take at once now.
  readonly replayRunsAtOnce: number;
}
