import { ApiProperty } from '@nestjs/swagger';

export const FAILED_DELIVERIES_LIMIT = 100;

export const MAX_FAILED_DELIVERIES_LIMIT = 1_000;

export class RedeliverFailedDeliveriesRequestDto {
  @ApiProperty({
    type: String,
    example: '2026-11-01T00:00:00Z',
    description:
      'Send again the deliveries received at or after this time that Spotlight gave up on, as an ISO 8601 time',
  })
  readonly since!: string;

  @ApiProperty({
    type: Number,
    required: false,
    example: FAILED_DELIVERIES_LIMIT,
    description: `At most this many deliveries, ${FAILED_DELIVERIES_LIMIT} when left out, up to ${MAX_FAILED_DELIVERIES_LIMIT}. While the answer is truncated, send the same request again`,
  })
  readonly limit?: number;
}
