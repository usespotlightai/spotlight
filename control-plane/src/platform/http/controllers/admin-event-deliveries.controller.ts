import {
  BadRequestException,
  Body,
  HttpCode,
  HttpStatus,
  NotFoundException,
  Post,
} from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiBody,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
} from '@nestjs/swagger';
import {
  DEFAULT_RETRY,
  EventDelivery,
  MAX_REDELIVERY_LIMIT,
} from '@platform/events/event-delivery';
import { EventSubscribers } from '@platform/events/event-subscribers';
import { AdminController } from '@platform/http/decorators/admin-controller.decorator';
import { RedeliverEventDeliveriesRequestDto } from '@platform/http/dto/redeliver-event-deliveries.request.dto';
import { RedeliverEventDeliveriesResponseDto } from '@platform/http/dto/redeliver-event-deliveries.response.dto';
import {
  redeliveryLimitOf,
  redeliverySinceOf,
} from '@platform/http/redelivery-request';

const subscriberOf = (raw: unknown): string | null => {
  if (raw === undefined || raw === null) {
    return null;
  }

  if (typeof raw !== 'string' || raw.trim() === '') {
    throw new BadRequestException(
      'Sorry, subscriber must name a subscriber, as in {"subscriber": "work.close-task-pull-request"}.',
    );
  }

  return raw.trim();
};

// The event deliveries of the outbox: one for each event and each subscriber that hears it.
@AdminController('event-deliveries')
export class AdminEventDeliveriesController {
  constructor(
    private readonly subscribers: EventSubscribers,
    private readonly delivery: EventDelivery,
  ) {}

  @Post('redeliver')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    operationId: 'redeliverEventDeliveries',
    summary: 'Send the dead letters of the outbox again',
    description: `Spotlight tries each event delivery ${DEFAULT_RETRY.maxAttempts} times, unless its subscriber sets its own retry. Then the delivery is a dead letter, and Spotlight logs that it gave up. This queues the dead letters of the events recorded at or after since again, of the subscriber named or else of every subscriber, and each gets all its attempts again. Only the dead letters of the kinds their subscriber still hears go again. Use it once the cause is mended, such as after a deploy that fixes a subscriber, with since a little before the first dead letter. One request queues at most limit dead letters; while the answer is truncated, send it again.`,
  })
  @ApiBody({ type: RedeliverEventDeliveriesRequestDto })
  @ApiOkResponse({ type: RedeliverEventDeliveriesResponseDto })
  @ApiBadRequestResponse({
    description: `A body without since as an ISO 8601 time, with a subscriber that is not a name, or with a limit that is not a whole number from 1 to ${MAX_REDELIVERY_LIMIT}`,
  })
  @ApiNotFoundResponse({
    description: 'No admin token is set, or no subscriber has the name',
  })
  async redeliver(
    @Body() body: RedeliverEventDeliveriesRequestDto | undefined,
  ): Promise<RedeliverEventDeliveriesResponseDto> {
    const since = redeliverySinceOf(body?.since);
    const limit = redeliveryLimitOf(body?.limit);
    const subscriber = subscriberOf(body?.subscriber);

    if (subscriber === null) {
      return new RedeliverEventDeliveriesResponseDto(
        await this.delivery.redeliverEvery(since, limit),
      );
    }

    if (!this.subscribers.named(subscriber)) {
      throw new NotFoundException(
        `Sorry, no event subscriber is called ${subscriber}.`,
      );
    }

    return new RedeliverEventDeliveriesResponseDto(
      await this.delivery.redeliver(subscriber, since, limit),
    );
  }
}
