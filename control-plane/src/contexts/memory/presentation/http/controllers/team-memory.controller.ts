import type { MemoryDto } from '@memory/application/dto/memory.dto';
import { ListTeamMemoriesQuery } from '@memory/application/queries/list-team-memories.query';
import { MemoryResponseDto } from '@memory/presentation/http/dto/memory.response.dto';
import { Controller, Get, Param, Query } from '@nestjs/common';
import { QueryBus } from '@nestjs/cqrs';
import {
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiQuery,
  ApiTags,
  ApiUnauthorizedResponse,
  ApiUnprocessableEntityResponse,
} from '@nestjs/swagger';
import type { AuthenticatedUser } from '@platform/http/authenticated-user';
import { CurrentUser } from '@platform/http/decorators/current-user.decorator';

const optional = (value: unknown): string | null =>
  typeof value === 'string' && value.trim() ? value : null;

@ApiTags('memories')
@ApiUnauthorizedResponse({ description: 'No valid session' })
@ApiParam({ name: 'teamId', type: String })
@Controller('teams/:teamId/memories')
export class TeamMemoryController {
  constructor(private readonly queryBus: QueryBus) {}

  @Get()
  @ApiOperation({
    operationId: 'listTeamMemories',
    summary:
      'The memory files the team’s memory sets send, as they stand now or stood at a time',
  })
  @ApiQuery({ name: 'line', required: false, type: String })
  @ApiQuery({ name: 'station', required: false, type: String })
  @ApiQuery({ name: 'repository', required: false, type: String })
  @ApiQuery({
    name: 'search',
    required: false,
    type: String,
    description: 'Words each memory’s text holds',
  })
  @ApiQuery({
    name: 'asOf',
    required: false,
    type: String,
    description: 'A time, to list what stood then',
  })
  @ApiOkResponse({ type: MemoryResponseDto, isArray: true })
  @ApiNotFoundResponse({ description: 'No such team for this caller' })
  @ApiUnprocessableEntityResponse({ description: 'asOf is not a time' })
  async list(
    @Param('teamId') teamId: string,
    @CurrentUser() user: AuthenticatedUser,
    @Query('line') line?: string,
    @Query('station') station?: string,
    @Query('repository') repository?: string,
    @Query('search') search?: string,
    @Query('asOf') asOf?: string,
  ): Promise<MemoryResponseDto[]> {
    const listed = await this.queryBus.execute<
      ListTeamMemoriesQuery,
      MemoryDto[]
    >(
      new ListTeamMemoriesQuery(teamId, user.id, {
        line: optional(line),
        station: optional(station),
        repository: optional(repository),
        search: optional(search),
        asOf: optional(asOf),
      }),
    );

    return listed.map((each) => new MemoryResponseDto(each));
  }
}
