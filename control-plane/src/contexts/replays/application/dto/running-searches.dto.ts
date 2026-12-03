import type { ReplayProgressDto } from '@replays/application/dto/replay-checks.dto';

export interface RunningSearchDto {
  readonly searchId: string;
  readonly lineId: string;
  readonly stationId: string;
  readonly state: string;
  readonly trigger: string;
  readonly objective: 'success' | 'cost';
  readonly startedAt: string;
  readonly progress: ReplayProgressDto;
}
