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
}
