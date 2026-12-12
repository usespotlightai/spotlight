import { ApiProperty } from '@nestjs/swagger';
import type {
  DroppedRunViewDto,
  ReplaySetEntryViewDto,
  ReplaySetViewDto,
} from '@replays/application/dto/replay-set-view.dto';

export class ReplaySetEntryResponseDto {
  @ApiProperty({
    description: 'The accepted run that replays of the station repeat',
  })
  readonly runId: string;

  @ApiProperty()
  readonly taskId: string;

  @ApiProperty({ type: String, nullable: true })
  readonly title: string | null;

  @ApiProperty({ format: 'date-time' })
  readonly endedAt: string;

  @ApiProperty({
    format: 'date-time',
    description: 'When the set took the run in',
  })
  readonly addedAt: string;

  constructor(entry: ReplaySetEntryViewDto) {
    this.runId = entry.runId;
    this.taskId = entry.taskId;
    this.title = entry.title;
    this.endedAt = entry.endedAt;
    this.addedAt = entry.addedAt;
  }
}

export class DroppedRunResponseDto {
  @ApiProperty()
  readonly runId: string;

  @ApiProperty({ format: 'date-time' })
  readonly droppedAt: string;

  constructor(dropped: DroppedRunViewDto) {
    this.runId = dropped.runId;
    this.droppedAt = dropped.droppedAt;
  }
}

export class ReplaySetResponseDto {
  @ApiProperty()
  readonly setId: string;

  @ApiProperty()
  readonly stationId: string;

  @ApiProperty({
    type: [ReplaySetEntryResponseDto],
    description: 'The runs replays of the station repeat, newest first',
  })
  readonly entries: readonly ReplaySetEntryResponseDto[];

  @ApiProperty({
    type: [DroppedRunResponseDto],
    description: 'Runs a person dropped, which the set never takes in again',
  })
  readonly dropped: readonly DroppedRunResponseDto[];

  @ApiProperty()
  readonly stationGone: boolean;

  @ApiProperty({
    type: String,
    format: 'date-time',
    nullable: true,
    description:
      'While its refreshes fail, when Spotlight tries again; null while they succeed',
  })
  readonly refreshRetryAt: string | null;

  constructor(set: ReplaySetViewDto) {
    this.setId = set.setId;
    this.stationId = set.stationId;
    this.entries = set.entries.map(
      (each) => new ReplaySetEntryResponseDto(each),
    );
    this.dropped = set.dropped.map((each) => new DroppedRunResponseDto(each));
    this.stationGone = set.stationGone;
    this.refreshRetryAt = set.refreshRetryAt;
  }
}
