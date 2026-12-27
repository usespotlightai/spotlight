import { AddBuiltInIntegrationCommand } from '@integrations/application/commands/add-built-in-integration.command';
import type { BuiltInIntegrationDto } from '@integrations/application/dto/built-in-integration.dto';
import { ListBuiltInIntegrationsQuery } from '@integrations/application/queries/list-built-in-integrations.query';
import { BuiltInIntegrationResponseDto } from '@integrations/presentation/http/dto/built-in-integration.response.dto';
import {
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  NotFoundException,
  Param,
  Put,
} from '@nestjs/common';
import { CommandBus, QueryBus } from '@nestjs/cqrs';
import {
  ApiForbiddenResponse,
  ApiNoContentResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import type { AuthenticatedUser } from '@platform/http/authenticated-user';
import { CurrentActor } from '@platform/http/decorators/current-actor.decorator';
import { CurrentUser } from '@platform/http/decorators/current-user.decorator';
import { respondCreated } from '@platform/http/resources/resource-responses';
import type { ResourceCreated } from '@shared-kernel/application/dto/resource-outcomes.dto';
import type { Actor } from '@shared-kernel/domain/value-objects/actor.vo';

@ApiTags('integrations')
@ApiUnauthorizedResponse({ description: 'No valid session' })
@Controller('teams/:teamId/built-in-integrations')
export class BuiltInIntegrationController {
  constructor(
    private readonly commandBus: CommandBus,
    private readonly queryBus: QueryBus,
  ) {}

  @Get()
  @ApiOperation({
    operationId: 'listBuiltInIntegrations',
    summary: 'List the integrations that a team can add without a definition',
  })
  @ApiParam({ name: 'teamId', example: 'team_1' })
  @ApiOkResponse({ type: BuiltInIntegrationResponseDto, isArray: true })
  @ApiNotFoundResponse({ description: 'No such team for this caller' })
  async list(
    @Param('teamId') teamId: string,
    @CurrentUser() user: AuthenticatedUser,
  ): Promise<BuiltInIntegrationResponseDto[]> {
    const listed = await this.queryBus.execute<
      ListBuiltInIntegrationsQuery,
      readonly BuiltInIntegrationDto[] | null
    >(new ListBuiltInIntegrationsQuery(teamId, user.id));

    if (!listed) {
      throw new NotFoundException();
    }

    return listed.map((each) => new BuiltInIntegrationResponseDto(each));
  }

  @Put(':integration')
  @ApiOperation({
    operationId: 'addBuiltInIntegration',
    summary: 'Add a built-in integration to a team, ready to connect',
  })
  @ApiParam({ name: 'teamId', example: 'team_1' })
  @ApiParam({ name: 'integration', example: 'linear' })
  @ApiNoContentResponse({
    description: 'The team has an integration of this name',
  })
  @ApiForbiddenResponse({ description: 'The caller is not a workspace admin' })
  @ApiNotFoundResponse({
    description: 'No such team for this caller, or no such integration',
  })
  @HttpCode(HttpStatus.NO_CONTENT)
  async add(
    @Param('teamId') teamId: string,
    @Param('integration') integration: string,
    @CurrentActor() actor: Actor,
  ): Promise<void> {
    const outcome = await this.commandBus.execute<
      AddBuiltInIntegrationCommand,
      ResourceCreated | null
    >(new AddBuiltInIntegrationCommand(teamId, integration, actor));

    if (outcome?.outcome !== 'already-exists') {
      await respondCreated('integration', outcome, async (id) => ({ id }));
    }
  }
}
