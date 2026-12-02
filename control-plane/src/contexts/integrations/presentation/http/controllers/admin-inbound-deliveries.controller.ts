import { RedeliverFailedDeliveriesCommand } from '@integrations/application/commands/redeliver-failed-deliveries.command';
import type { DeliveryRedeliveryDto } from '@integrations/application/dto/delivery-redelivery.dto';
import {
  FAILED_DELIVERIES_LIMIT,
  MAX_FAILED_DELIVERIES_LIMIT,
  RedeliverFailedDeliveriesRequestDto,
} from '@integrations/presentation/http/dto/redeliver-failed-deliveries.request.dto';
import { RedeliverFailedDeliveriesResponseDto } from '@integrations/presentation/http/dto/redeliver-failed-deliveries.response.dto';
import { Body, HttpCode, HttpStatus, Post } from '@nestjs/common';
import { CommandBus } from '@nestjs/cqrs';
import {
  ApiBadRequestResponse,
  ApiBody,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
} from '@nestjs/swagger';
import { AdminController } from '@platform/http/decorators/admin-controller.decorator';
import {
  redeliveryLimitOf,
  redeliverySinceOf,
} from '@platform/http/redelivery-request';

// The webhook deliveries that Spotlight received from integrations, such as GitHub, and reads into happenings for the lines to react to.
@AdminController('inbound-deliveries')
export class AdminInboundDeliveriesController {
  constructor(private readonly commandBus: CommandBus) {}

  @Post('redeliver')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    operationId: 'redeliverInboundDeliveries',
    summary: 'Read again the webhook deliveries that Spotlight gave up on',
    description:
      'Spotlight reads each webhook delivery into happenings, and its lines react to them, such as moving a task to Completed when its pull request merges. Spotlight tries a delivery it could not read again a few times, then gives up and logs "Gave up reading a delivery". This queues every delivery that failed at or after since again, and each gets all its attempts again. That includes a delivery Spotlight failed at once without retrying, such as one whose payload it could not read; it fails again at once unless its cause is mended too. Use it once the cause is mended, such as after a deploy that fixes a task Spotlight could not load, with since a little before the first failure. A happening that a line already reacted to is not reacted to again. One request queues at most limit deliveries; while the answer is truncated, send it again.',
  })
  @ApiBody({ type: RedeliverFailedDeliveriesRequestDto })
  @ApiOkResponse({ type: RedeliverFailedDeliveriesResponseDto })
  @ApiBadRequestResponse({
    description: `A body without since as an ISO 8601 time, or with a limit that is not a whole number from 1 to ${MAX_FAILED_DELIVERIES_LIMIT}`,
  })
  @ApiNotFoundResponse({ description: 'No admin token is set' })
  async redeliver(
    @Body() body: RedeliverFailedDeliveriesRequestDto | undefined,
  ): Promise<RedeliverFailedDeliveriesResponseDto> {
    const since = redeliverySinceOf(body?.since);
    const limit =
      redeliveryLimitOf(body?.limit, MAX_FAILED_DELIVERIES_LIMIT) ??
      FAILED_DELIVERIES_LIMIT;

    return new RedeliverFailedDeliveriesResponseDto(
      await this.commandBus.execute<
        RedeliverFailedDeliveriesCommand,
        DeliveryRedeliveryDto
      >(new RedeliverFailedDeliveriesCommand(since, limit)),
    );
  }
}
