import { ApiProperty } from '@nestjs/swagger';
import type { StationSearchabilityDto } from '@replays/application/dto/station-searchability.dto';
import type { NotSearchableText } from '@replays/application/rendering/not-searchable.text';
import {
  CALIBRATION_STATUSES,
  type CalibrationStatus,
} from '@replays/domain/services/calibration-status';
import {
  NOT_SEARCHABLE_KINDS,
  type NotSearchable,
} from '@replays/domain/services/station-searchability';

export class NotSearchableResponseDto {
  @ApiProperty({ enum: NOT_SEARCHABLE_KINDS })
  readonly kind: NotSearchable['kind'];

  @ApiProperty({
    description: 'What keeps the search back, as a sentence to show as a title',
    example: 'The line has no replay_check block.',
  })
  readonly reason: string;

  @ApiProperty({
    description:
      'What to do about it, with any figures, to show under the reason',
    example:
      'A calibration replays the station under the ceiling of this block. Please add a replay_check block to the line.',
  })
  readonly todo: string;

  @ApiProperty({
    description:
      'Whether it keeps a search from running or being trusted. A station with no judge can still be searched, on the accepted change alone',
  })
  readonly blocking: boolean;

  constructor(reason: NotSearchableText) {
    this.kind = reason.kind;
    this.reason = reason.reason;
    this.todo = reason.todo;
    this.blocking = reason.blocking;
  }
}

export class StationSearchabilityResponseDto {
  @ApiProperty()
  readonly stationId: string;

  @ApiProperty({
    description:
      'Whether no blocking reason holds. A search can still skip for a reason it reports when it runs, such as a ceiling too low for the set',
  })
  readonly searchable: boolean;

  @ApiProperty({
    enum: CALIBRATION_STATUSES,
    nullable: true,
    type: String,
    description:
      'The calibration of the live config, as read by readStationCalibration. Null while the station has no replay set',
  })
  readonly calibration: CalibrationStatus['kind'] | null;

  @ApiProperty({
    type: [NotSearchableResponseDto],
    description:
      'Each reason a search can’t start or be trusted, or tells configs less apart, with what to do about it',
  })
  readonly reasons: readonly NotSearchableResponseDto[];

  constructor(searchability: StationSearchabilityDto) {
    this.stationId = searchability.stationId;
    this.searchable = searchability.searchable;
    this.calibration = searchability.calibration;
    this.reasons = searchability.reasons.map(
      (each) => new NotSearchableResponseDto(each),
    );
  }
}
