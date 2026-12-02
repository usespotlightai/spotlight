import type { DeliveryRedeliveryDto } from '@integrations/application/dto/delivery-redelivery.dto';
import { ApiProperty } from '@nestjs/swagger';

export class RedeliverFailedDeliveriesResponseDto {
  @ApiProperty({
    example: 3,
    description:
      'How many deliveries Spotlight queued again. Each gets all its attempts again',
  })
  readonly queued: number;

  @ApiProperty({
    example: false,
    description:
      'Spotlight stopped at the limit, and more deliveries may wait. Send the same request again to queue them',
  })
  readonly truncated: boolean;

  constructor(redelivery: DeliveryRedeliveryDto) {
    this.queued = redelivery.queued;
    this.truncated = redelivery.truncated;
  }
}
