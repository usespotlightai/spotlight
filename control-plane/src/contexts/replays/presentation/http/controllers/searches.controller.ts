import { Get, HttpCode, HttpStatus, Param, Post } from '@nestjs/common';
import { CommandBus, QueryBus } from '@nestjs/cqrs';
import {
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
import { OpenLeftCandidatePullRequestCommand } from '@replays/application/commands/open-left-candidate-pull-request.command';
import { StopSearchCommand } from '@replays/application/commands/stop-search.command';
import type { RunningSearchesDto } from '@replays/application/dto/running-searches.dto';
import { ListRunningSearchesQuery } from '@replays/application/queries/list-running-searches.query';
import { RunningSearchesResponseDto } from '@replays/presentation/http/dto/running-searches.response.dto';
import type { ResourceUpdated } from '@shared-kernel/application/dto/resource-outcomes.dto';
import type { Actor } from '@shared-kernel/domain/value-objects/actor.vo';
import type { Principal } from '@shared-kernel/domain/value-objects/principal.vo';

const KIND = 'search';

@InAudience('automation')
@ConventionalApiController('teams/:teamId', 'replays')
@ApiParam({ name: 'teamId', type: String })
@ApiProblemResponse(
  HttpStatus.NOT_FOUND,
  'No such team or search for this caller',
)
export class SearchesController {
  constructor(
    private readonly commandBus: CommandBus,
    private readonly queryBus: QueryBus,
  ) {}

  @Get('searches')
  @ApiOperation({
    operationId: 'listRunningSearches',
    summary:
      'List the team’s station searches that are still running, whoever or whatever started them, with how far their replays got',
  })
  @ApiOkResponse({ type: RunningSearchesResponseDto })
  async list(
    @Param('teamId') teamId: string,
    @CurrentPrincipal() principal: Principal,
  ): Promise<RunningSearchesResponseDto> {
    return new RunningSearchesResponseDto(
      await this.queryBus.execute<ListRunningSearchesQuery, RunningSearchesDto>(
        new ListRunningSearchesQuery(teamId, principal),
      ),
    );
  }

  @Post('searches/:searchId/stop')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({
    operationId: 'stopSearch',
    summary:
      'Stop a running station search, whether a person or a schedule started it: it proposes nothing more, its queued replay runs are dropped and its runs in flight are cancelled',
  })
  @ApiParam({ name: 'searchId', type: String })
  @ApiNoContentResponse({
    description:
      'The search stopped, with stop reason requested. One that had finished and waits for new tasks, or replays them, stays finished and proposes nothing.',
  })
  @ApiProblemResponse(HttpStatus.CONFLICT, 'The search has already ended')
  @ApiProblemResponse(
    HttpStatus.FORBIDDEN,
    'A caller who may read the team but not plan',
  )
  async stop(
    @Param('teamId') teamId: string,
    @Param('searchId') searchId: string,
    @CurrentActor() actor: Actor,
  ): Promise<void> {
    await respondUpdated(
      KIND,
      await this.commandBus.execute<StopSearchCommand, ResourceUpdated>(
        new StopSearchCommand(teamId, searchId, actor),
      ),
      async () => undefined,
    );
  }

  @Post('searches/:searchId/left-candidate/pull-request')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({
    operationId: 'openLeftCandidatePullRequest',
    summary:
      'Open the config pull request of the best candidate a search left to a person, as it may hide the failure, for the team to review',
  })
  @ApiParam({ name: 'searchId', type: String })
  @ApiNoContentResponse({
    description:
      'The search picked the candidate; its config pull request opens like any other pick’s',
  })
  @ApiProblemResponse(
    HttpStatus.CONFLICT,
    'The search left no candidate to a person, the station has an open config pull request, or its config changed since the search',
  )
  @ApiProblemResponse(
    HttpStatus.FORBIDDEN,
    'A caller who may read the team but not plan',
  )
  async openLeftCandidatePullRequest(
    @Param('teamId') teamId: string,
    @Param('searchId') searchId: string,
    @CurrentActor() actor: Actor,
  ): Promise<void> {
    await respondUpdated(
      KIND,
      await this.commandBus.execute<
        OpenLeftCandidatePullRequestCommand,
        ResourceUpdated
      >(new OpenLeftCandidatePullRequestCommand(teamId, searchId, actor)),
      async () => undefined,
    );
  }
}
