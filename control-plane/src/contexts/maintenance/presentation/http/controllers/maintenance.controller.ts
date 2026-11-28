import { DismissPatternCommand } from '@maintenance/application/commands/dismiss-pattern.command';
import { FilePatternCommand } from '@maintenance/application/commands/file-pattern.command';
import type {
  LineMaintenanceDto,
  PatternDetailDto,
} from '@maintenance/application/dto/maintenance.dto';
import { ListLinePatternsQuery } from '@maintenance/application/queries/list-line-patterns.query';
import { ReadPatternQuery } from '@maintenance/application/queries/read-pattern.query';
import { ReadTaskMaintenanceQuery } from '@maintenance/application/queries/read-task-maintenance.query';
import {
  CorrectionPatternDetailResponseDto,
  LineMaintenanceResponseDto,
  TaskMaintenanceResponseDto,
} from '@maintenance/presentation/http/dto/maintenance.response.dto';
import {
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Post,
} from '@nestjs/common';
import { CommandBus, QueryBus } from '@nestjs/cqrs';
import {
  ApiConflictResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiTags,
  ApiUnauthorizedResponse,
  ApiUnprocessableEntityResponse,
} from '@nestjs/swagger';
import type { AuthenticatedUser } from '@platform/http/authenticated-user';
import { CurrentUser } from '@platform/http/decorators/current-user.decorator';

@ApiTags('maintenance')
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
    operationId: 'listCorrectionPatterns',
    summary:
      'The mistakes people keep correcting on a line, ranked, with how maintenance changed the correction rate',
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

  @Get('maintenance/patterns/:patternId')
  @ApiOperation({
    operationId: 'readCorrectionPattern',
    summary: 'A correction pattern and the corrections behind it',
  })
  @ApiParam({ name: 'patternId', type: String })
  @ApiOkResponse({ type: CorrectionPatternDetailResponseDto })
  pattern(
    @Param('teamId') teamId: string,
    @Param('patternId') patternId: string,
    @CurrentUser() user: AuthenticatedUser,
  ): Promise<CorrectionPatternDetailResponseDto> {
    return this.patternOf(teamId, patternId, user.id);
  }

  @Post('maintenance/patterns/:patternId/file')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    operationId: 'fileCorrectionPattern',
    summary:
      'Act on a pattern: a codebase pattern becomes a maintenance task, a station pattern a station search, a process pattern a proposed memory',
  })
  @ApiParam({ name: 'patternId', type: String })
  @ApiOkResponse({ type: CorrectionPatternDetailResponseDto })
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
  ): Promise<CorrectionPatternDetailResponseDto> {
    await this.commandBus.execute<FilePatternCommand, void>(
      new FilePatternCommand(teamId, patternId, user.id),
    );

    return this.patternOf(teamId, patternId, user.id);
  }

  @Post('maintenance/patterns/:patternId/dismiss')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    operationId: 'dismissCorrectionPattern',
    summary:
      'Leave a pattern be: it comes back after 90 days, or sooner with twice the corrections',
  })
  @ApiParam({ name: 'patternId', type: String })
  @ApiOkResponse({ type: CorrectionPatternDetailResponseDto })
  @ApiUnprocessableEntityResponse({
    description: 'The pattern does not wait for the team',
  })
  async dismiss(
    @Param('teamId') teamId: string,
    @Param('patternId') patternId: string,
    @CurrentUser() user: AuthenticatedUser,
  ): Promise<CorrectionPatternDetailResponseDto> {
    await this.commandBus.execute<DismissPatternCommand, void>(
      new DismissPatternCommand(teamId, patternId, user.id),
    );

    return this.patternOf(teamId, patternId, user.id);
  }

  @Get('tasks/:taskId/maintenance')
  @ApiOperation({
    operationId: 'readTaskMaintenance',
    summary:
      'The correction pattern a maintenance task was filed to fix, with its evidence',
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
  ): Promise<CorrectionPatternDetailResponseDto> {
    return new CorrectionPatternDetailResponseDto(
      await this.queryBus.execute<ReadPatternQuery, PatternDetailDto>(
        new ReadPatternQuery(teamId, patternId, viewerId),
      ),
    );
  }
}
