import { Body, Get, HttpCode, HttpStatus, Param, Post } from '@nestjs/common';
import { CommandBus, QueryBus } from '@nestjs/cqrs';
import {
  ApiBody,
  ApiNoContentResponse,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
} from '@nestjs/swagger';
import { CurrentActor } from '@platform/http/decorators/current-actor.decorator';
import { CurrentPrincipal } from '@platform/http/decorators/current-principal.decorator';
import { InAudience } from '@platform/http/decorators/in-audience.decorator';
import {
  ApiProblemResponse,
  ConventionalApiController,
} from '@platform/http/resources/conventional-api';
import { respondUpdated } from '@platform/http/resources/resource-responses';
import { StartCanaryCommand } from '@replays/application/commands/start-canary.command';
import { StopCanaryCommand } from '@replays/application/commands/stop-canary.command';
import type { CanaryDto } from '@replays/application/dto/canaries.dto';
import { ListCanariesQuery } from '@replays/application/queries/list-canaries.query';
import { ReadCanaryQuery } from '@replays/application/queries/read-canary.query';
import { daysIn } from '@replays/presentation/http/controllers/requests';
import {
  CanariesResponseDto,
  CanaryResponseDto,
  StartCanaryRequestDto,
} from '@replays/presentation/http/dto/canaries.response.dto';
import type { ResourceUpdated } from '@shared-kernel/application/dto/resource-outcomes.dto';
import type { Actor } from '@shared-kernel/domain/value-objects/actor.vo';
import type { Principal } from '@shared-kernel/domain/value-objects/principal.vo';

const KIND = 'canary';

@InAudience('automation')
@ConventionalApiController('teams/:teamId', 'replays')
@ApiParam({ name: 'teamId', type: String })
@ApiProblemResponse(
  HttpStatus.NOT_FOUND,
  'No such team, canary or config pull request for this caller',
)
export class CanariesController {
  constructor(
    private readonly commandBus: CommandBus,
    private readonly queryBus: QueryBus,
  ) {}

  @Get('canaries')
  @ApiOperation({
    operationId: 'listCanaries',
    summary:
      'List the team’s canaries, running and recent: each runs a config pull request’s config on a share of its station’s live tasks before it merges, and compares it with live',
  })
  @ApiOkResponse({ type: CanariesResponseDto })
  async list(
    @Param('teamId') teamId: string,
    @CurrentPrincipal() principal: Principal,
  ): Promise<CanariesResponseDto> {
    return new CanariesResponseDto(
      await this.queryBus.execute<ListCanariesQuery, CanaryDto[]>(
        new ListCanariesQuery(teamId, principal),
      ),
    );
  }

  @Get('canaries/:canaryId')
  @ApiOperation({
    operationId: 'readCanary',
    summary: 'Read a canary, with its arms, guards and decision so far',
  })
  @ApiParam({ name: 'canaryId', type: String })
  @ApiOkResponse({ type: CanaryResponseDto })
  async read(
    @Param('teamId') teamId: string,
    @Param('canaryId') canaryId: string,
    @CurrentPrincipal() principal: Principal,
  ): Promise<CanaryResponseDto> {
    return new CanaryResponseDto(
      await this.queryBus.execute<ReadCanaryQuery, CanaryDto>(
        new ReadCanaryQuery(teamId, canaryId, principal),
      ),
    );
  }

  @Post('config-pull-requests/:pullRequestId/canary')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    operationId: 'startCanary',
    summary:
      'Approve the config of an open config pull request to run on a share of its station’s live tasks, under the line’s canary settings, for as long as the station’s volume needs or the days asked for; answers the canary it already runs, if any',
  })
  @ApiParam({ name: 'pullRequestId', type: String })
  @ApiBody({ type: StartCanaryRequestDto, required: false })
  @ApiOkResponse({ type: CanaryResponseDto })
  @ApiProblemResponse(
    HttpStatus.CONFLICT,
    'The pull request is not open, the line’s canary is off, the live config changed since the pull request opened, the station runs another canary, the station’s volume cannot decide it within the line’s window (undecidable), more days were asked for than the window allows, or the line does not take the config',
  )
  @ApiProblemResponse(
    HttpStatus.FORBIDDEN,
    'A caller who may read the team but not plan',
  )
  async start(
    @Param('teamId') teamId: string,
    @Param('pullRequestId') pullRequestId: string,
    @Body() body: unknown,
    @CurrentActor() actor: Actor,
  ): Promise<CanaryResponseDto> {
    return respondUpdated(
      KIND,
      await this.commandBus.execute<StartCanaryCommand, ResourceUpdated>(
        new StartCanaryCommand(teamId, pullRequestId, actor, daysIn(body)),
      ),
      async (canaryId) =>
        new CanaryResponseDto(
          await this.queryBus.execute<ReadCanaryQuery, CanaryDto>(
            new ReadCanaryQuery(teamId, canaryId, actor.principal),
          ),
        ),
    );
  }

  @Post('canaries/:canaryId/stop')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({
    operationId: 'stopCanary',
    summary:
      'Stop a running canary: its station runs only its live config again, and its pull request stays open',
  })
  @ApiParam({ name: 'canaryId', type: String })
  @ApiNoContentResponse({ description: 'The canary stopped' })
  @ApiProblemResponse(HttpStatus.CONFLICT, 'The canary has already ended')
  @ApiProblemResponse(
    HttpStatus.FORBIDDEN,
    'A caller who may read the team but not plan',
  )
  async stop(
    @Param('teamId') teamId: string,
    @Param('canaryId') canaryId: string,
    @CurrentActor() actor: Actor,
  ): Promise<void> {
    await respondUpdated(
      KIND,
      await this.commandBus.execute<StopCanaryCommand, ResourceUpdated>(
        new StopCanaryCommand(teamId, canaryId, actor),
      ),
      async () => undefined,
    );
  }
}
