import { DismissPatternCommand } from '@maintenance/application/commands/dismiss-pattern.command';
import { FilePatternCommand } from '@maintenance/application/commands/file-pattern.command';
import type {
  GroupingSpendDto,
  LineMaintenanceDto,
  PatternDetailDto,
  PatternMatchDto,
} from '@maintenance/application/dto/maintenance.dto';
import { ListLinePatternsQuery } from '@maintenance/application/queries/list-line-patterns.query';
import { ReadGroupingSpendQuery } from '@maintenance/application/queries/read-grouping-spend.query';
import { ReadPatternQuery } from '@maintenance/application/queries/read-pattern.query';
import { ReadTaskMaintenanceQuery } from '@maintenance/application/queries/read-task-maintenance.query';
import { SearchTeamPatternsQuery } from '@maintenance/application/queries/search-team-patterns.query';
import {
  GroupingSpendResponseDto,
  PATTERN_DETAIL_SCHEMA,
  type PatternDetailResponseDto,
  PatternFromCorrectionsDetailResponseDto,
  PatternFromUsageDetailResponseDto,
  patternDetailToResponse,
  LineMaintenanceResponseDto,
  PatternMatchResponseDto,
  TaskMaintenanceResponseDto,
} from '@maintenance/presentation/http/dto/maintenance.response.dto';
import {
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  Query,
} from '@nestjs/common';
import { CommandBus, QueryBus } from '@nestjs/cqrs';
import {
  ApiExtraModels,
  ApiConflictResponse,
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

@ApiTags('maintenance')
@ApiExtraModels(
  PatternFromCorrectionsDetailResponseDto,
  PatternFromUsageDetailResponseDto,
)
@ApiUnauthorizedResponse({ description: 'No valid session' })
@ApiParam({ name: 'teamId', type: String })
@ApiNotFoundResponse({
  description: 'No such team, line, task or pattern for this caller',
})
@Controller('teams/:teamId')
export class MaintenanceController {
  constructor(
    private readonly queryBus: QueryBus,
    private readonly commandBus: CommandBus,
  ) {}

  @Get('lines/:lineId/maintenance/patterns')
  @ApiOperation({
    operationId: 'listLinePatterns',
    summary:
      'The patterns of a line, from what people keep correcting and from what the runs show, ranked, with how maintenance changed the correction rate',
  })
  @ApiParam({ name: 'lineId', type: String })
  @ApiOkResponse({ type: LineMaintenanceResponseDto })
  async patterns(
    @Param('teamId') teamId: string,
    @Param('lineId') lineId: string,
    @CurrentUser() user: AuthenticatedUser,
  ): Promise<LineMaintenanceResponseDto> {
    return new LineMaintenanceResponseDto(
      await this.queryBus.execute<ListLinePatternsQuery, LineMaintenanceDto>(
        new ListLinePatternsQuery(teamId, lineId, user.id),
      ),
    );
  }

  @Get('maintenance/grouping-spend')
  @ApiOperation({
    operationId: 'readGroupingSpend',
    summary:
      'What grouping corrections cost the team this month, against the monthly cap of the team. All lines of the team share it',
  })
  @ApiOkResponse({ type: GroupingSpendResponseDto })
  async groupingSpend(
    @Param('teamId') teamId: string,
    @CurrentUser() user: AuthenticatedUser,
  ): Promise<GroupingSpendResponseDto> {
    return new GroupingSpendResponseDto(
      await this.queryBus.execute<ReadGroupingSpendQuery, GroupingSpendDto>(
        new ReadGroupingSpendQuery(teamId, user.id),
      ),
    );
  }

  @Get('maintenance/patterns')
  @ApiOperation({
    operationId: 'searchTeamPatterns',
    summary:
      'The patterns of the team whose summary holds each word of the search, the latest seen first. At most 10',
  })
  @ApiQuery({
    name: 'search',
    required: true,
    type: String,
    description: 'The words, in any case. At most 200 characters',
  })
  @ApiOkResponse({ type: PatternMatchResponseDto, isArray: true })
  async search(
    @Param('teamId') teamId: string,
    @Query('search') search: string | undefined,
    @CurrentUser() user: AuthenticatedUser,
  ): Promise<PatternMatchResponseDto[]> {
    const matches = await this.queryBus.execute<
      SearchTeamPatternsQuery,
      PatternMatchDto[]
    >(new SearchTeamPatternsQuery(teamId, user.id, search ?? ''));

    return matches.map((each) => new PatternMatchResponseDto(each));
  }

  @Get('maintenance/patterns/:patternId')
  @ApiOperation({
    operationId: 'readPattern',
    summary: 'A pattern and the corrections or the usage finding behind it',
  })
  @ApiParam({ name: 'patternId', type: String })
  @ApiOkResponse({ schema: PATTERN_DETAIL_SCHEMA })
  pattern(
    @Param('teamId') teamId: string,
    @Param('patternId') patternId: string,
    @CurrentUser() user: AuthenticatedUser,
  ): Promise<PatternDetailResponseDto> {
    return this.patternOf(teamId, patternId, user.id);
  }

  @Post('maintenance/patterns/:patternId/file')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    operationId: 'filePattern',
    summary:
      'Act on a pattern: a codebase pattern becomes a maintenance task, a station pattern a station search, a process pattern a proposed memory',
  })
  @ApiParam({ name: 'patternId', type: String })
  @ApiOkResponse({ schema: PATTERN_DETAIL_SCHEMA })
  @ApiConflictResponse({
    description:
      'The line has its most open maintenance tasks, or the pattern cannot be routed',
  })
  @ApiUnprocessableEntityResponse({
    description: 'The pattern does not wait for the team',
  })
  async file(
    @Param('teamId') teamId: string,
    @Param('patternId') patternId: string,
    @CurrentUser() user: AuthenticatedUser,
  ): Promise<PatternDetailResponseDto> {
    await this.commandBus.execute<FilePatternCommand, void>(
      new FilePatternCommand(teamId, patternId, user.id),
    );

    return this.patternOf(teamId, patternId, user.id);
  }

  @Post('maintenance/patterns/:patternId/dismiss')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    operationId: 'dismissPattern',
    summary:
      'Leave a pattern be: it comes back after 90 days, or sooner with twice the corrections or twice its threshold',
  })
  @ApiParam({ name: 'patternId', type: String })
  @ApiOkResponse({ schema: PATTERN_DETAIL_SCHEMA })
  @ApiUnprocessableEntityResponse({
    description: 'The pattern does not wait for the team',
  })
  async dismiss(
    @Param('teamId') teamId: string,
    @Param('patternId') patternId: string,
    @CurrentUser() user: AuthenticatedUser,
  ): Promise<PatternDetailResponseDto> {
    await this.commandBus.execute<DismissPatternCommand, void>(
      new DismissPatternCommand(teamId, patternId, user.id),
    );

    return this.patternOf(teamId, patternId, user.id);
  }

  @Get('tasks/:taskId/maintenance')
  @ApiOperation({
    operationId: 'readTaskMaintenance',
    summary:
      'The pattern a maintenance task was filed to fix, with its evidence',
  })
  @ApiParam({ name: 'taskId', type: String })
  @ApiOkResponse({ type: TaskMaintenanceResponseDto })
  async task(
    @Param('teamId') teamId: string,
    @Param('taskId') taskId: string,
    @CurrentUser() user: AuthenticatedUser,
  ): Promise<TaskMaintenanceResponseDto> {
    return new TaskMaintenanceResponseDto(
      await this.queryBus.execute<
        ReadTaskMaintenanceQuery,
        PatternDetailDto | null
      >(new ReadTaskMaintenanceQuery(teamId, taskId, user.id)),
    );
  }

  private async patternOf(
    teamId: string,
    patternId: string,
    viewerId: string,
  ): Promise<PatternDetailResponseDto> {
    return patternDetailToResponse(
      await this.queryBus.execute<ReadPatternQuery, PatternDetailDto>(
        new ReadPatternQuery(teamId, patternId, viewerId),
      ),
    );
  }
}
