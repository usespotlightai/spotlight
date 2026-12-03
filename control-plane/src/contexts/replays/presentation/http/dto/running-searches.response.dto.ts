import { ApiProperty } from '@nestjs/swagger';
import type { RunningSearchDto } from '@replays/application/dto/running-searches.dto';
import { SEARCH_LIFECYCLE } from '@replays/domain/lifecycles/search.lifecycle';
import { REPLAY_RUNS_AT_ONCE } from '@replays/domain/services/replay-dispatch';
import {
  SEARCH_OBJECTIVES,
  type SearchObjective,
} from '@replays/domain/value-objects/search-objective';
import { SEARCH_STATES } from '@replays/domain/value-objects/search-state';
import { SEARCH_TRIGGERS } from '@replays/domain/value-objects/search-trigger';
import { ReplayProgressResponseDto } from '@replays/presentation/http/dto/replay-checks.response.dto';

export class RunningSearchResponseDto {
  @ApiProperty()
  readonly searchId: string;

  @ApiProperty()
  readonly lineId: string;

  @ApiProperty()
  readonly stationId: string;

  @ApiProperty({
    enum: SEARCH_STATES.filter((state) => !SEARCH_LIFECYCLE.isTerminal(state)),
  })
  readonly state: string;

  @ApiProperty({
    enum: SEARCH_TRIGGERS,
    description: 'What started it: a schedule, an alert, or a person’s request',
  })
  readonly trigger: string;

  @ApiProperty({ enum: SEARCH_OBJECTIVES })
  readonly objective: SearchObjective;

  @ApiProperty({ example: '2026-09-30T08:00:00.000Z' })
  readonly startedAt: string;

  @ApiProperty({
    type: ReplayProgressResponseDto,
    description: 'How far all its replays got so far',
  })
  readonly progress: ReplayProgressResponseDto;

  constructor(search: RunningSearchDto) {
    this.searchId = search.searchId;
    this.lineId = search.lineId;
    this.stationId = search.stationId;
    this.state = search.state;
    this.trigger = search.trigger;
    this.objective = search.objective;
    this.startedAt = search.startedAt;
    this.progress = new ReplayProgressResponseDto(search.progress);
  }
}

export class RunningSearchesResponseDto {
  @ApiProperty({ type: RunningSearchResponseDto, isArray: true })
  readonly items: RunningSearchResponseDto[];

  @ApiProperty({
    description: `How many replay runs Spotlight runs at once for the workspace, shared by every replay and search (${REPLAY_RUNS_AT_ONCE})`,
  })
  readonly replayRunsAtOnce: number;

  constructor(searches: readonly RunningSearchDto[]) {
    this.items = searches.map((each) => new RunningSearchResponseDto(each));
    this.replayRunsAtOnce = REPLAY_RUNS_AT_ONCE;
  }
}
