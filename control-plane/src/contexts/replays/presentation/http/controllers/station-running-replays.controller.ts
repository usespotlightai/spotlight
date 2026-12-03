import { Get, HttpStatus, Param } from '@nestjs/common';
import { QueryBus } from '@nestjs/cqrs';
import { ApiOkResponse, ApiOperation, ApiParam } from '@nestjs/swagger';
import { CurrentPrincipal } from '@platform/http/decorators/current-principal.decorator';
import { InAudience } from '@platform/http/decorators/in-audience.decorator';
import {
  ApiProblemResponse,
  ConventionalApiController,
} from '@platform/http/resources/conventional-api';
import type { StationRunningReplaysDto } from '@replays/application/dto/station-running-replays.dto';
import { ReadStationRunningReplaysQuery } from '@replays/application/queries/read-station-running-replays.query';
import { StationRunningReplaysResponseDto } from '@replays/presentation/http/dto/station-running-replays.response.dto';
import type { Principal } from '@shared-kernel/domain/value-objects/principal.vo';

@InAudience('automation')
@ConventionalApiController('teams/:teamId', 'replays')
@ApiParam({ name: 'teamId', type: String })
@ApiProblemResponse(
  HttpStatus.NOT_FOUND,
  'No such team or station for this caller',
)
export class StationRunningReplaysController {
  constructor(private readonly queryBus: QueryBus) {}

  @Get('lines/:lineId/stations/:stationId/running-replays')
  @ApiOperation({
    operationId: 'readStationRunningReplays',
    summary:
      'What Spotlight is replaying for a station now: its search or change test while it runs, and its replay checks whose replay is queued or running',
  })
  @ApiParam({ name: 'lineId', type: String })
  @ApiParam({ name: 'stationId', type: String })
  @ApiOkResponse({ type: StationRunningReplaysResponseDto })
  async read(
    @Param('teamId') teamId: string,
    @Param('lineId') lineId: string,
    @Param('stationId') stationId: string,
    @CurrentPrincipal() principal: Principal,
  ): Promise<StationRunningReplaysResponseDto> {
    return new StationRunningReplaysResponseDto(
      await this.queryBus.execute<
        ReadStationRunningReplaysQuery,
        StationRunningReplaysDto
      >(
        new ReadStationRunningReplaysQuery(
          teamId,
          lineId,
          stationId,
          principal,
        ),
      ),
    );
  }
}
