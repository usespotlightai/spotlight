import {
  RecordHistoryCheckCommand,
  type CheckedCommitReport,
  type ReportedCheck,
} from '@maintenance/application/commands/record-history-check.command';
import type { CheckCorrectionsDto } from '@maintenance/application/dto/maintenance.dto';
import { ReadCheckCorrectionsQuery } from '@maintenance/application/queries/read-check-corrections.query';
import {
  CHECK_OUTCOMES,
  type CheckTally,
} from '@maintenance/domain/value-objects/history-check';
import { HistoryCheckRequestDto } from '@maintenance/presentation/http/dto/history-check.request.dto';
import {
  CheckCorrectionsResponseDto,
  CheckTallyResponseDto,
} from '@maintenance/presentation/http/dto/maintenance.response.dto';
import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  UnprocessableEntityException,
} from '@nestjs/common';
import { CommandBus, QueryBus } from '@nestjs/cqrs';
import {
  ApiBody,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiTags,
  ApiUnauthorizedResponse,
  ApiUnprocessableEntityResponse,
} from '@nestjs/swagger';
import { CurrentMachine } from '@platform/http/decorators/current-machine.decorator';
import { MachineOnly } from '@platform/http/decorators/machine-only.decorator';

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null;

const commitOf = (raw: unknown): CheckedCommitReport => {
  if (
    !isRecord(raw) ||
    typeof raw.repository !== 'string' ||
    typeof raw.commit !== 'string'
  ) {
    throw new UnprocessableEntityException(
      'Each commit names its repository and the commit',
    );
  }

  return { repository: raw.repository, commit: raw.commit };
};

const reportedOf = (raw: unknown): ReportedCheck => {
  const outcome = isRecord(raw)
    ? CHECK_OUTCOMES.find((each) => each === raw.outcome)
    : undefined;

  if (
    !isRecord(raw) ||
    typeof raw.correctionId !== 'string' ||
    !outcome ||
    typeof raw.pathsOmitted !== 'number'
  ) {
    throw new UnprocessableEntityException(
      `Each result names a correction, one of ${CHECK_OUTCOMES.join(', ')}, and how many paths it left out`,
    );
  }

  return {
    correctionId: raw.correctionId,
    outcome,
    paths: Array.isArray(raw.paths)
      ? raw.paths.filter((each): each is string => typeof each === 'string')
      : [],
    pathsOmitted: raw.pathsOmitted,
  };
};

@ApiTags('runners')
@ApiUnauthorizedResponse({
  description: 'Missing, no longer valid or wrong runner token',
})
@ApiParam({ name: 'runId', type: String })
@ApiNotFoundResponse({
  description: 'No such run leased by this runner, or it fixes no pattern',
})
@MachineOnly()
@Controller('runs/:runId/maintenance')
export class RunnerMaintenanceController {
  constructor(
    private readonly commandBus: CommandBus,
    private readonly queryBus: QueryBus,
  ) {}

  @Get('corrections')
  @ApiOperation({
    operationId: 'readMaintenanceCorrections',
    summary:
      'The corrections behind the pattern the run’s maintenance task fixes, for checking a new check against history',
  })
  @ApiOkResponse({ type: CheckCorrectionsResponseDto })
  async corrections(
    @Param('runId') runId: string,
    @CurrentMachine() runnerId: string,
  ): Promise<CheckCorrectionsResponseDto> {
    return new CheckCorrectionsResponseDto(
      await this.queryBus.execute<
        ReadCheckCorrectionsQuery,
        CheckCorrectionsDto
      >(new ReadCheckCorrectionsQuery(runId, runnerId)),
    );
  }

  @Post('checks')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    operationId: 'recordMaintenanceCheck',
    summary:
      'Keep what a check found on each correction behind the run’s pattern, for the team to see on the task',
  })
  @ApiBody({ type: HistoryCheckRequestDto })
  @ApiOkResponse({ type: CheckTallyResponseDto })
  @ApiUnprocessableEntityResponse({
    description: 'No command, no results, or a result about another pattern',
  })
  async check(
    @Param('runId') runId: string,
    @Body() body: HistoryCheckRequestDto | undefined,
    @CurrentMachine() runnerId: string,
  ): Promise<CheckTallyResponseDto> {
    const results = Array.isArray(body?.results)
      ? body.results.map(reportedOf)
      : [];

    return new CheckTallyResponseDto(
      await this.commandBus.execute<RecordHistoryCheckCommand, CheckTally>(
        new RecordHistoryCheckCommand(
          runId,
          runnerId,
          typeof body?.command === 'string' ? body.command : '',
          results,
          Array.isArray(body?.commits) ? body.commits.map(commitOf) : [],
        ),
      ),
    );
  }
}
