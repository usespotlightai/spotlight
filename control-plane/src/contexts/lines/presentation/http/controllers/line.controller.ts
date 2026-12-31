import { ChooseDefaultAgentCommand } from '@lines/application/commands/choose-default-agent.command';
import type { ChosenDefaultAgent } from '@lines/application/dto/chosen-default-agent.dto';
import type { LineDto } from '@lines/application/dto/line.dto';
import { ListLinesQuery } from '@lines/application/queries/list-lines.query';
import { ChooseDefaultAgentRequestDto } from '@lines/presentation/http/dto/line.request.dto';
import { LineResponseDto } from '@lines/presentation/http/dto/line.response.dto';
import { defaultAgentInput } from '@lines/presentation/http/mappers/default-agent-input';
import { LineHttpMapper } from '@lines/presentation/http/mappers/line.http.mapper';
import {
  Body,
  Controller,
  ForbiddenException,
  Get,
  HttpCode,
  HttpStatus,
  NotFoundException,
  Param,
  Put,
} from '@nestjs/common';
import { CommandBus, QueryBus } from '@nestjs/cqrs';
import {
  ApiBadRequestResponse,
  ApiBody,
  ApiConflictResponse,
  ApiForbiddenResponse,
  ApiNoContentResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiTags,
  ApiUnauthorizedResponse,
  ApiUnprocessableEntityResponse,
} from '@nestjs/swagger';
import type { AuthenticatedUser } from '@platform/http/authenticated-user';
import { CurrentActor } from '@platform/http/decorators/current-actor.decorator';
import { CurrentUser } from '@platform/http/decorators/current-user.decorator';
import type { Actor } from '@shared-kernel/domain/value-objects/actor.vo';

@ApiTags('lines')
@ApiUnauthorizedResponse({ description: 'No valid session' })
@Controller('teams/:teamId/lines')
export class LineController {
  constructor(
    private readonly commandBus: CommandBus,
    private readonly queryBus: QueryBus,
  ) {}

  @Get()
  @ApiOperation({
    operationId: 'listTeamLines',
    summary: 'List a team’s lines, each with its stations in order',
  })
  @ApiParam({ name: 'teamId', example: '9c2e6d5a-1f47-4c8b-9a3d-2b7e5f0c1d84' })
  @ApiOkResponse({ type: LineResponseDto, isArray: true })
  @ApiNotFoundResponse({ description: 'No such team for this caller' })
  async list(
    @Param('teamId') teamId: string,
    @CurrentUser() user: AuthenticatedUser,
  ): Promise<LineResponseDto[]> {
    const lines = await this.queryBus.execute<ListLinesQuery, LineDto[] | null>(
      new ListLinesQuery(teamId, user.id),
    );

    if (!lines) {
      throw new NotFoundException();
    }

    return lines.map((each) => LineHttpMapper.toResponse(each));
  }

  @Put(':lineId/default-agent')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({
    operationId: 'chooseDefaultAgent',
    summary: 'Choose the agent that looks after a line’s new tasks',
    description:
      'It gets the questions and failures of new tasks that no other agent has. Open tasks stay as they are.',
  })
  @ApiParam({ name: 'teamId', example: '9c2e6d5a-1f47-4c8b-9a3d-2b7e5f0c1d84' })
  @ApiParam({ name: 'lineId', example: '7b2c9e14-3a5d-4c8f-b6e1-9d0a2f7c5b43' })
  @ApiBody({ type: ChooseDefaultAgentRequestDto })
  @ApiNoContentResponse({ description: 'The line has this default agent' })
  @ApiBadRequestResponse({ description: 'A field of the wrong type' })
  @ApiForbiddenResponse({
    description:
      'Terraform manages the line, or the caller is not a workspace admin',
  })
  @ApiNotFoundResponse({ description: 'No such line for this caller' })
  @ApiConflictResponse({
    description: 'Somebody else changed the line at the same time',
  })
  @ApiUnprocessableEntityResponse({ description: 'Not the key of an agent' })
  async chooseAgent(
    @Param('teamId') teamId: string,
    @Param('lineId') lineId: string,
    @Body() body: unknown,
    @CurrentActor() actor: Actor,
  ): Promise<void> {
    const outcome = await this.commandBus.execute<
      ChooseDefaultAgentCommand,
      ChosenDefaultAgent
    >(
      new ChooseDefaultAgentCommand(
        teamId,
        lineId,
        actor,
        defaultAgentInput(body),
      ),
    );

    if (outcome === 'not-found') {
      throw new NotFoundException();
    }

    if (outcome === 'forbidden') {
      throw new ForbiddenException(
        'Only workspace admins can choose a line’s default agent.',
      );
    }
  }
}
