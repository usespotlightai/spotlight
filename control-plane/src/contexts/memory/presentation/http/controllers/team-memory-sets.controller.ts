import type { TeamMemorySetDto } from '@memory/application/dto/team-memory-set.dto';
import { ListTeamMemorySetsQuery } from '@memory/application/queries/list-team-memory-sets.query';
import { TeamMemorySetResponseDto } from '@memory/presentation/http/dto/team-memory-set.response.dto';
import { Controller, Get, Param } from '@nestjs/common';
import { QueryBus } from '@nestjs/cqrs';
import {
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import type { AuthenticatedUser } from '@platform/http/authenticated-user';
import { CurrentUser } from '@platform/http/decorators/current-user.decorator';

@ApiTags('memories')
@ApiUnauthorizedResponse({ description: 'No valid session' })
@ApiParam({ name: 'teamId', type: String })
@Controller('teams/:teamId/memory-sets')
export class TeamMemorySetsController {
  constructor(private readonly queryBus: QueryBus) {}

  @Get()
  @ApiOperation({
    operationId: 'listTeamMemorySets',
    summary:
      'The team’s memory sets: where each applies, which folder sends its files, and whether Spotlight can propose memories there',
  })
  @ApiOkResponse({ type: TeamMemorySetResponseDto, isArray: true })
  @ApiNotFoundResponse({ description: 'No such team for this caller' })
  async list(
    @Param('teamId') teamId: string,
    @CurrentUser() user: AuthenticatedUser,
  ): Promise<TeamMemorySetResponseDto[]> {
    const listed = await this.queryBus.execute<
      ListTeamMemorySetsQuery,
      TeamMemorySetDto[]
    >(new ListTeamMemorySetsQuery(teamId, user.id));

    return listed.map((each) => new TeamMemorySetResponseDto(each));
  }
}
