import { ApiProperty } from '@nestjs/swagger';
import {
  MAX_REDELIVERY_LIMIT,
  REDELIVERY_LIMIT,
} from '@platform/events/event-delivery';

export class RedeliverEventDeliveriesRequestDto {
  @ApiProperty({
    type: String,
    example: '2026-11-01T00:00:00Z',
    description:
      'Send again the dead letters of the events recorded at or after this time, as an ISO 8601 time',
  })
  readonly since!: string;

  @ApiProperty({
    type: String,
    required: false,
    example: 'work.close-task-pull-request',
    description:
      'Only the dead letters of this subscriber, as the log names it. Left out, the dead letters of every subscriber',
  })
  readonly subscriber?: string;

  @ApiProperty({
    type: Number,
    required: false,
    example: REDELIVERY_LIMIT,
    description: `At most this many dead letters, ${REDELIVERY_LIMIT} when left out, up to ${MAX_REDELIVERY_LIMIT}. While the answer is truncated, send the same request again`,
  })
  readonly limit?: number;
}
