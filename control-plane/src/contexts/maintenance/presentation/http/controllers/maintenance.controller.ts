import { DismissPatternCommand } from '@maintenance/application/commands/dismiss-pattern.command';
import {
  FilePatternCommand,
  type FiledTaskEdit,
} from '@maintenance/application/commands/file-pattern.command';
import { FixPatternInConfigCommand } from '@maintenance/application/commands/fix-pattern-in-config.command';
import { SweepLineUsageCommand } from '@maintenance/application/commands/sweep-line-usage.command';
import type {
  GroupingSpendDto,
  LessonDto,
  LineMaintenanceDto,
  PatternDetailDto,
  PatternMatchDto,
  PatternTaskDraftDto,
  UsageSweepDto,
} from '@maintenance/application/dto/maintenance.dto';
import { ListLessonsQuery } from '@maintenance/application/queries/list-lessons.query';
import { ListLinePatternsQuery } from '@maintenance/application/queries/list-line-patterns.query';
import { ReadGroupingSpendQuery } from '@maintenance/application/queries/read-grouping-spend.query';
import { ReadPatternTaskDraftQuery } from '@maintenance/application/queries/read-pattern-task-draft.query';
import { ReadPatternQuery } from '@maintenance/application/queries/read-pattern.query';
import { ReadTaskMaintenanceQuery } from '@maintenance/application/queries/read-task-maintenance.query';
import { SearchTeamPatternsQuery } from '@maintenance/application/queries/search-team-patterns.query';
import { DismissPatternRequestDto } from '@maintenance/presentation/http/dto/dismiss-pattern.request.dto';
import { FilePatternRequestDto } from '@maintenance/presentation/http/dto/file-pattern.request.dto';
import {
  GroupingSpendResponseDto,
  LessonResponseDto,
  PATTERN_DETAIL_SCHEMA,
  type PatternDetailResponseDto,
  PatternFromCorrectionsDetailResponseDto,
  PatternFromUsageDetailResponseDto,
  patternDetailToResponse,
  LineMaintenanceResponseDto,
  PatternMatchResponseDto,
  PatternTaskDraftResponseDto,
  TaskMaintenanceResponseDto,
} from '@maintenance/presentation/http/dto/maintenance.response.dto';
import {
  SWEEP_DESCRIPTION,
  UsageSweepResponseDto,
} from '@maintenance/presentation/http/dto/usage-sweep.response.dto';
import {
  BadRequestException,
  Body,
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
  ApiAcceptedResponse,
  ApiBadRequestResponse,
  ApiBody,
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

const UNCLEAR_TASK =
  'Sorry, the body must give title, description and stationId as text, if it gives them.';

const textOrNone = (body: object, field: string): string | null => {
  const value: unknown = Reflect.get(body, field);

  if (value === undefined || value === null) {
    return null;
  }

  if (typeof value !== 'string') {
    throw new BadRequestException(UNCLEAR_TASK);
  }

  return value;
};

const taskEditOf = (raw: unknown): FiledTaskEdit => {
  const body: object = typeof raw === 'object' && raw !== null ? raw : {};

  return {
    title: textOrNone(body, 'title'),
    description: textOrNone(body, 'description'),
    stationId: textOrNone(body, 'stationId'),
  };
};

const dismissReasonOf = (raw: unknown): string | null => {
  const value: unknown =
    typeof raw === 'object' && raw !== null
      ? Reflect.get(raw, 'reason')
      : undefined;

  if (value === undefined || value === null) {
    return null;
  }
  if (typeof value !== 'string') {
    throw new BadRequestException(
      'Sorry, the body must give the reason as text, if it gives one.',
    );
  }

  return value;
};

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

  @Post('lines/:lineId/maintenance/usage-sweep')
  @HttpCode(HttpStatus.ACCEPTED)
  @ApiOperation({
    operationId: 'sweepLineUsage',
    summary: 'Run every usage pattern detector on a line now',
    description: SWEEP_DESCRIPTION,
  })
  @ApiParam({ name: 'lineId', type: String })
  @ApiAcceptedResponse({ type: UsageSweepResponseDto })
  async sweepUsage(
    @Param('teamId') teamId: string,
    @Param('lineId') lineId: string,
    @CurrentUser() user: AuthenticatedUser,
  ): Promise<UsageSweepResponseDto> {
    return new UsageSweepResponseDto(
      await this.commandBus.execute<SweepLineUsageCommand, UsageSweepDto>(
        new SweepLineUsageCommand(lineId, { teamId, viewerId: user.id }),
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

  @Get('maintenance/lessons')
  @ApiOperation({
    operationId: 'listLessons',
    summary:
      'What the outcomes of the team’s station searches taught: each lesson with all its evidence, gate results included, its derived verdict and confidence, and the lesson that supersedes it. Newest evidence first',
  })
  @ApiQuery({ name: 'lineId', required: false, type: String })
  @ApiQuery({ name: 'stationId', required: false, type: String })
  @ApiOkResponse({ type: LessonResponseDto, isArray: true })
  async lessons(
    @Param('teamId') teamId: string,
    @Query('lineId') lineId: string | undefined,
    @Query('stationId') stationId: string | undefined,
    @CurrentUser() user: AuthenticatedUser,
  ): Promise<LessonResponseDto[]> {
    const lessons = await this.queryBus.execute<ListLessonsQuery, LessonDto[]>(
      new ListLessonsQuery(teamId, user.id, lineId ?? null, stationId ?? null),
    );

    return lessons.map((each) => new LessonResponseDto(each));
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

  @Get('maintenance/patterns/:patternId/task-draft')
  @ApiOperation({
    operationId: 'readPatternTaskDraft',
    summary:
      'The maintenance task a codebase pattern would file: its title, its brief and the work stations it can go to, for a person to read and change before filing',
  })
  @ApiParam({ name: 'patternId', type: String })
  @ApiOkResponse({ type: PatternTaskDraftResponseDto })
  @ApiConflictResponse({
    description: 'The pattern does not go to a task',
  })
  async taskDraft(
    @Param('teamId') teamId: string,
    @Param('patternId') patternId: string,
    @CurrentUser() user: AuthenticatedUser,
  ): Promise<PatternTaskDraftResponseDto> {
    return new PatternTaskDraftResponseDto(
      await this.queryBus.execute<
        ReadPatternTaskDraftQuery,
        PatternTaskDraftDto
      >(new ReadPatternTaskDraftQuery(teamId, patternId, user.id)),
    );
  }

  @Post('maintenance/patterns/:patternId/file')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    operationId: 'filePattern',
    summary:
      'Act on a pattern: a codebase pattern becomes a maintenance task, a station pattern a station search, a process pattern a proposed memory',
    description:
      'For a pattern that goes to a task, the body can change the title and description of the task, and the work station it goes to. A body that changes them for a pattern that goes elsewhere is refused.',
  })
  @ApiParam({ name: 'patternId', type: String })
  @ApiBody({ type: FilePatternRequestDto, required: false })
  @ApiOkResponse({ schema: PATTERN_DETAIL_SCHEMA })
  @ApiBadRequestResponse({
    description: 'A title, description or station that is not text',
  })
  @ApiConflictResponse({
    description:
      'The line has its most open maintenance tasks, the pattern cannot be routed, or the station is not a work station of the line',
  })
  @ApiUnprocessableEntityResponse({
    description:
      'The pattern does not wait for the team, or the title or description is not valid for a task',
  })
  async file(
    @Param('teamId') teamId: string,
    @Param('patternId') patternId: string,
    @Body() body: FilePatternRequestDto | undefined,
    @CurrentUser() user: AuthenticatedUser,
  ): Promise<PatternDetailResponseDto> {
    await this.commandBus.execute<FilePatternCommand, void>(
      new FilePatternCommand(teamId, patternId, user.id, taskEditOf(body)),
    );

    return this.patternOf(teamId, patternId, user.id);
  }

  @Post('maintenance/patterns/:patternId/dismiss')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    operationId: 'dismissPattern',
    summary:
      'Leave a pattern be: it comes back after 90 days, or sooner with twice the corrections or twice its threshold',
    description:
      'A pattern filed to a maintenance task can be dismissed too: its slot frees, the task gets a note saying so, and what happens to the task later no longer moves the pattern. The task itself stays where it is for the person to move or delete.',
  })
  @ApiParam({ name: 'patternId', type: String })
  @ApiOkResponse({ schema: PATTERN_DETAIL_SCHEMA })
  @ApiBody({ type: DismissPatternRequestDto, required: false })
  @ApiBadRequestResponse({ description: 'The reason is not text' })
  @ApiUnprocessableEntityResponse({
    description:
      'The pattern neither waits for the team nor for its maintenance task, or the reason is too long',
  })
  async dismiss(
    @Param('teamId') teamId: string,
    @Param('patternId') patternId: string,
    @Body() body: DismissPatternRequestDto | undefined,
    @CurrentUser() user: AuthenticatedUser,
  ): Promise<PatternDetailResponseDto> {
    await this.commandBus.execute<DismissPatternCommand, void>(
      new DismissPatternCommand(
        teamId,
        patternId,
        user.id,
        dismissReasonOf(body),
      ),
    );

    return this.patternOf(teamId, patternId, user.id);
  }

  @Post('maintenance/patterns/:patternId/fixed-in-config')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    operationId: 'fixPatternInConfig',
    summary:
      'Say a pattern is fixed by a change a person made to the station config by hand: it is watched as a merged fix is',
    description:
      "The fix is the first change to the config of the pattern's station since the pattern was last seen, or the config applied by now when the station kept one config all the while it was seen. When the runs cannot tell, the pattern is watched without a config check. Spotlight checks that the station's runs took it, and the pattern settles or opens again as after a merged fix. Only for a pattern about a station config or the code its agents write.",
  })
  @ApiParam({ name: 'patternId', type: String })
  @ApiOkResponse({ schema: PATTERN_DETAIL_SCHEMA })
  @ApiUnprocessableEntityResponse({
    description:
      'The pattern does not wait for the team, or is not about a station config or the code its agents write',
  })
  async fixedInConfig(
    @Param('teamId') teamId: string,
    @Param('patternId') patternId: string,
    @CurrentUser() user: AuthenticatedUser,
  ): Promise<PatternDetailResponseDto> {
    await this.commandBus.execute<FixPatternInConfigCommand, void>(
      new FixPatternInConfigCommand(teamId, patternId, user.id),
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
