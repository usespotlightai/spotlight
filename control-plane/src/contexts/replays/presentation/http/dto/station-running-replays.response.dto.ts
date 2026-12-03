import { ApiProperty } from '@nestjs/swagger';
import { MoneyResponseDto } from '@platform/http/dto/money.response.dto';
import type {
  RunningReplayCheckDto,
  RunningSearchDto,
  StationRunningReplaysDto,
} from '@replays/application/dto/station-running-replays.dto';
import { SEARCH_STATES } from '@replays/domain/value-objects/search-state';
import { SEARCH_TRIGGERS } from '@replays/domain/value-objects/search-trigger';

export class StationRunningSearchResponseDto {
  @ApiProperty()
  readonly searchId: string;

  @ApiProperty({
    enum: SEARCH_TRIGGERS,
    description:
      'What started it: its schedule, an alert, or a request, such as a person asking to test a change',
  })
  readonly trigger: RunningSearchDto['trigger'];

  @ApiProperty({ enum: SEARCH_STATES })
  readonly state: RunningSearchDto['state'];

  @ApiProperty()
  readonly startedAt: string;

  @ApiProperty({
    type: [String],
    description: 'The candidates people or agents asked it to replay, by name',
  })
  readonly requested: string[];

  @ApiProperty({ type: MoneyResponseDto })
  readonly spent: MoneyResponseDto;

  @ApiProperty({
    type: MoneyResponseDto,
    description: 'The most it may spend',
  })
  readonly ceiling: MoneyResponseDto;

  constructor(search: RunningSearchDto) {
    this.searchId = search.searchId;
    this.trigger = search.trigger;
    this.state = search.state;
    this.startedAt = search.startedAt;
    this.requested = [...search.requested];
    this.spent = new MoneyResponseDto(search.spent);
    this.ceiling = new MoneyResponseDto(search.ceiling);
  }
}

export class RunningReplayCheckResponseDto {
  @ApiProperty()
  readonly checkId: string;

  @ApiProperty({
    type: Number,
    nullable: true,
    description: 'The pull request that plans the change',
  })
  readonly pullRequest: number | null;

  @ApiProperty({
    type: String,
    nullable: true,
    description: 'The commit that plans the change',
  })
  readonly commit: string | null;

  @ApiProperty()
  readonly startedAt: string;

  constructor(check: RunningReplayCheckDto) {
    this.checkId = check.checkId;
    this.pullRequest = check.pullRequest;
    this.commit = check.commit;
    this.startedAt = check.startedAt;
  }
}

export class StationRunningReplaysResponseDto {
  @ApiProperty({
    type: StationRunningSearchResponseDto,
    nullable: true,
    description: 'The station’s search while it runs; none when none runs',
  })
  readonly search: StationRunningSearchResponseDto | null;

  @ApiProperty({
    type: [RunningReplayCheckResponseDto],
    description:
      'The station’s replay checks whose replay is queued or running, the newest first',
  })
  readonly checks: RunningReplayCheckResponseDto[];

  constructor(running: StationRunningReplaysDto) {
    this.search = running.search
      ? new StationRunningSearchResponseDto(running.search)
      : null;
    this.checks = running.checks.map(
      (each) => new RunningReplayCheckResponseDto(each),
    );
  }
}
