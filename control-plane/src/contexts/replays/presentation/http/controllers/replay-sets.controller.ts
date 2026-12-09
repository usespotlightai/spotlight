import { Delete, Get, HttpStatus, Param } from '@nestjs/common';
import { CommandBus, QueryBus } from '@nestjs/cqrs';
import { ApiOkResponse, ApiOperation, ApiParam } from '@nestjs/swagger';
import { CurrentActor } from '@platform/http/decorators/current-actor.decorator';
import { CurrentPrincipal } from '@platform/http/decorators/current-principal.decorator';
import { InAudience } from '@platform/http/decorators/in-audience.decorator';
import {
  ApiProblemResponse,
  ConventionalApiController,
} from '@platform/http/resources/conventional-api';
import { ProblemException } from '@platform/http/resources/problem.exception';
import { DropReplaySetEntryCommand } from '@replays/application/commands/drop-replay-set-entry.command';
import type {
  ReplaySetEntryDropped,
  ReplaySetViewDto,
} from '@replays/application/dto/replay-set-view.dto';
import { ReadReplaySetQuery } from '@replays/application/queries/read-replay-set.query';
import { ReplaySetResponseDto } from '@replays/presentation/http/dto/replay-set.response.dto';
import type { Actor } from '@shared-kernel/domain/value-objects/actor.vo';
import type { Principal } from '@shared-kernel/domain/value-objects/principal.vo';

const KIND = 'replay set';

@InAudience('automation')
@ConventionalApiController('teams/:teamId', 'replays')
@ApiParam({ name: 'teamId', type: String })
@ApiParam({ name: 'stationId', type: String })
@ApiProblemResponse(
  HttpStatus.NOT_FOUND,
  'No such team or station for this caller, or the station has no replay set yet',
)
export class ReplaySetsController {
  constructor(
    private readonly commandBus: CommandBus,
    private readonly queryBus: QueryBus,
  ) {}

  @Get('stations/:stationId/replay-set')
  @ApiOperation({
    operationId: 'readReplaySet',
    summary:
      'Read the accepted runs that replays of a station repeat, and the runs people dropped from them',
  })
  @ApiOkResponse({ type: ReplaySetResponseDto })
  async read(
    @Param('teamId') teamId: string,
    @Param('stationId') stationId: string,
    @CurrentPrincipal() principal: Principal,
  ): Promise<ReplaySetResponseDto> {
    return new ReplaySetResponseDto(
      await this.queryBus.execute<ReadReplaySetQuery, ReplaySetViewDto>(
        new ReadReplaySetQuery(teamId, stationId, principal),
      ),
    );
  }

  @Delete('stations/:stationId/replay-set/entries/:runId')
  @ApiOperation({
    operationId: 'dropReplaySetEntry',
    summary:
      'Drop a run from a station’s replay set for good; the set takes in the next eligible run in its place',
    description:
      'Use it for a run whose accepted change no longer stands for good work, such as one a later fix replaced. The set never takes the run in again.',
  })
  @ApiParam({ name: 'runId', type: String })
  @ApiOkResponse({ type: ReplaySetResponseDto })
  @ApiProblemResponse(
    HttpStatus.CONFLICT,
    'A replay, a search or a check that waits for its baseline uses the set, or its station is gone',
  )
  @ApiProblemResponse(
    HttpStatus.FORBIDDEN,
    'A caller who may read the team but not plan',
  )
  async drop(
    @Param('teamId') teamId: string,
    @Param('stationId') stationId: string,
    @Param('runId') runId: string,
    @CurrentActor() actor: Actor,
  ): Promise<ReplaySetResponseDto> {
    const dropped = await this.commandBus.execute<
      DropReplaySetEntryCommand,
      ReplaySetEntryDropped
    >(new DropReplaySetEntryCommand(teamId, stationId, runId, actor));

    if (dropped.outcome === 'forbidden') {
      throw ProblemException.forbidden(KIND, dropped.act);
    }

    return new ReplaySetResponseDto(dropped.set);
  }
}
