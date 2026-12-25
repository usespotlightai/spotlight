import {
  AcceptDeliveryCommand,
  type DeliveryAddress,
} from '@integrations/application/commands/accept-delivery.command';
import type { DeliveryReceipt } from '@integrations/application/dto/delivery-receipt.dto';
import { DeliveryUnreadableError } from '@integrations/application/errors/delivery-unreadable.error';
import type { UnverifiedDelivery } from '@integrations/application/ports/webhook-provider.port';
import { ExpectedDeliveryGuard } from '@integrations/presentation/http/guards/expected-delivery.guard';
import {
  BadRequestException,
  Controller,
  HttpStatus,
  Param,
  PayloadTooLargeException,
  Post,
  Req,
  Res,
  UnauthorizedException,
  UseGuards,
} from '@nestjs/common';
import { CommandBus } from '@nestjs/cqrs';
import { ApiExcludeEndpoint, ApiTags } from '@nestjs/swagger';
import { CAUSE_HEADER } from '@platform/http/cause-header';
import { AcceptsLargeBodyOfAnyone } from '@platform/http/decorators/accepts-large-body.decorator';
import { AllowAnonymous } from '@platform/http/decorators/allow-anonymous.decorator';
import { UnreadJson } from '@platform/http/unread-json';
import { nonEmpty } from '@shared-kernel/domain/non-empty';

type DeliveryHeaders = Record<string, string | string[] | undefined>;

interface Delivering {
  readonly headers: DeliveryHeaders;
  readonly body?: unknown;
  readonly rawBody?: Uint8Array;
}

interface Answerable {
  status(code: number): Answerable;
  send(body?: string): void;
}

const causeIn = (headers: DeliveryHeaders): string | null => {
  const named = headers[CAUSE_HEADER];
  const cause = Array.isArray(named) ? named[0] : named;

  const trimmed = cause?.trim();

  return !nonEmpty(trimmed) ? null : trimmed;
};

const readJson = (json: UnreadJson): unknown => {
  try {
    return json.read();
  } catch (error) {
    throw error instanceof BadRequestException
      ? new DeliveryUnreadableError(error.message)
      : error;
  }
};

// A form is read as every ordinary request is, and has few fields.
const deliveryIn = ({
  headers,
  body,
  rawBody,
}: Delivering): UnverifiedDelivery => ({
  headers,
  raw: rawBody ?? null,
  hasMoreValuesThan: (most) =>
    body instanceof UnreadJson && body.hasMoreValuesThan(most),
  read: () => (body instanceof UnreadJson ? readJson(body) : body),
});

@ApiTags('webhooks')
@UseGuards(ExpectedDeliveryGuard)
@Controller('webhooks')
export class WebhookController {
  constructor(private readonly commandBus: CommandBus) {}

  // Keep this route before `:integration`. If not, `w` matches as an integration name.
  @AcceptsLargeBodyOfAnyone()
  @Post('w/:slug/t/:teamKey/:integration')
  @AllowAnonymous()
  @ApiExcludeEndpoint()
  async deliveredToTeam(
    @Param('slug') slug: string,
    @Param('teamKey') teamKey: string,
    @Param('integration') integration: string,
    @Req() request: Delivering,
    @Res() response: Answerable,
  ): Promise<void> {
    await this.take(integration, { slug, teamKey }, request, response);
  }

  @AcceptsLargeBodyOfAnyone()
  @Post(':integration')
  @AllowAnonymous()
  @ApiExcludeEndpoint()
  async delivered(
    @Param('integration') integration: string,
    @Req() request: Delivering,
    @Res() response: Answerable,
  ): Promise<void> {
    await this.take(integration, null, request, response);
  }

  private async take(
    integration: string,
    addressedTo: DeliveryAddress | null,
    request: Delivering,
    response: Answerable,
  ): Promise<void> {
    const receipt: DeliveryReceipt = await this.commandBus.execute(
      new AcceptDeliveryCommand(
        integration,
        addressedTo,
        deliveryIn(request),
        causeIn(request.headers),
      ),
    );

    if (receipt.kind === 'refused') {
      throw new UnauthorizedException();
    }

    if (receipt.kind === 'too-large') {
      throw new PayloadTooLargeException(
        `The body takes more than ${receipt.mostBytes / 1024 / 1024} MB with each number written out in full, as in 1000000 for 1e6.`,
      );
    }

    if (receipt.kind === 'unreadable') {
      throw new BadRequestException(receipt.reason);
    }

    if (receipt.kind === 'answered') {
      response.status(HttpStatus.OK).send(receipt.body);
      return;
    }

    response.status(HttpStatus.NO_CONTENT).send();
  }
}
