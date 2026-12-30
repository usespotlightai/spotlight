import {
  Body,
  Controller,
  ForbiddenException,
  HttpCode,
  HttpStatus,
  NotFoundException,
  Param,
  Put,
  UnprocessableEntityException,
} from '@nestjs/common';
import { CommandBus } from '@nestjs/cqrs';
import {
  ApiBadGatewayResponse,
  ApiConflictResponse,
  ApiForbiddenResponse,
  ApiNoContentResponse,
  ApiNotFoundResponse,
  ApiOperation,
  ApiParam,
  ApiTags,
  ApiUnauthorizedResponse,
  ApiUnprocessableEntityResponse,
} from '@nestjs/swagger';
import { CurrentActor } from '@platform/http/decorators/current-actor.decorator';
import type { ModelKeySet } from '@secrets/application/commands/handlers/set-model-key.handler';
import { SetModelKeyCommand } from '@secrets/application/commands/set-model-key.command';
import { SetModelKeyRequestDto } from '@secrets/presentation/http/dto/set-model-key.request.dto';
import type { Actor } from '@shared-kernel/domain/value-objects/actor.vo';

const keyIn = (body: SetModelKeyRequestDto | undefined): unknown => body?.key;

@ApiTags('workspaces')
@ApiUnauthorizedResponse({ description: 'No valid session' })
@Controller('workspaces')
export class ModelKeyController {
  constructor(private readonly commandBus: CommandBus) {}

  @Put(':slug/model-key')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({
    operationId: 'setWorkspaceModelKey',
    summary:
      'Check an Anthropic or OpenAI API key with its provider, and store it as the workspace secret that the harnesses read',
  })
  @ApiParam({ name: 'slug', example: 'acme-inc' })
  @ApiNoContentResponse({ description: 'Spotlight stores the key' })
  @ApiForbiddenResponse({
    description:
      'You do not manage secrets, or the secret is not bound to the provider',
  })
  @ApiNotFoundResponse({ description: 'No such workspace for this caller' })
  @ApiConflictResponse({
    description: 'Terraform sets this secret, or it changed meanwhile',
  })
  @ApiUnprocessableEntityResponse({
    description:
      'This is no key of either provider, or its provider refuses it',
  })
  @ApiBadGatewayResponse({
    description: 'The provider did not answer. Nothing is stored',
  })
  async set(
    @Param('slug') slug: string,
    @Body() body: SetModelKeyRequestDto,
    @CurrentActor() actor: Actor,
  ): Promise<void> {
    const key = keyIn(body);

    if (typeof key !== 'string') {
      throw new UnprocessableEntityException('The key must be a string.');
    }

    const set = await this.commandBus.execute<SetModelKeyCommand, ModelKeySet>(
      new SetModelKeyCommand(slug, actor, key),
    );

    if (!set) {
      throw new NotFoundException();
    }

    if (set.outcome === 'forbidden') {
      throw new ForbiddenException(`You need the ${set.act} permission`);
    }
  }
}
