import { AcceptMemoryCommand } from '@memory/application/commands/accept-memory.command';
import { RejectMemoryCommand } from '@memory/application/commands/reject-memory.command';
import type { MemoryReviewDto } from '@memory/application/dto/memory-review.dto';
import { ReadMemoryReviewQuery } from '@memory/application/queries/read-memory-review.query';
import { MemoryReviewResponseDto } from '@memory/presentation/http/dto/memory-review.response.dto';
import {
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  NotFoundException,
  Param,
  Post,
} from '@nestjs/common';
import { CommandBus, QueryBus } from '@nestjs/cqrs';
import {
  ApiConflictResponse,
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import type { AuthenticatedUser } from '@platform/http/authenticated-user';
import { CurrentUser } from '@platform/http/decorators/current-user.decorator';

const NOT_THE_TEAM = {
  description:
    'The caller is neither a member of the team nor an admin of its workspace',
};

@ApiTags('memories')
@ApiUnauthorizedResponse({ description: 'No valid session' })
@ApiParam({ name: 'teamId', type: String })
@ApiParam({ name: 'taskId', type: String })
@ApiParam({ name: 'runId', type: String })
@Controller('teams/:teamId/tasks/:taskId/runs/:runId/memories')
export class MemoryReviewController {
  constructor(
    private readonly queryBus: QueryBus,
    private readonly commandBus: CommandBus,
  ) {}

  @Get()
  @ApiOperation({
    operationId: 'readMemoryReview',
    summary:
      'The memories a run proposed to remember or forget, each with what it cites, where it is written and its pull request',
  })
  @ApiOkResponse({ type: MemoryReviewResponseDto })
  @ApiNotFoundResponse({ description: 'No such task for this caller' })
  async review(
    @Param('teamId') teamId: string,
    @Param('taskId') taskId: string,
    @Param('runId') runId: string,
    @CurrentUser() user: AuthenticatedUser,
  ): Promise<MemoryReviewResponseDto> {
    return this.reviewOf(teamId, taskId, runId, user.id);
  }

  @Post(':memoryId/accept')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    operationId: 'acceptMemory',
    summary:
      'Accept a proposed memory: Spotlight writes it into its memory pull request, and merging that pull request makes it real',
  })
  @ApiParam({ name: 'memoryId', type: String })
  @ApiOkResponse({ type: MemoryReviewResponseDto })
  @ApiNotFoundResponse({ description: 'No such memory for this caller' })
  @ApiForbiddenResponse(NOT_THE_TEAM)
  @ApiConflictResponse({
    description: 'It was accepted, merged or closed meanwhile',
  })
  async accept(
    @Param('teamId') teamId: string,
    @Param('taskId') taskId: string,
    @Param('runId') runId: string,
    @Param('memoryId') memoryId: string,
    @CurrentUser() user: AuthenticatedUser,
  ): Promise<MemoryReviewResponseDto> {
    await this.commandBus.execute<AcceptMemoryCommand, void>(
      new AcceptMemoryCommand(teamId, taskId, runId, memoryId, user.id),
    );

    return this.reviewOf(teamId, taskId, runId, user.id);
  }

  @Post(':memoryId/reject')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    operationId: 'rejectMemory',
    summary:
      'Dismiss a proposed memory: it is never written, or it leaves its pull request, and a pull request left with nothing is closed',
  })
  @ApiParam({ name: 'memoryId', type: String })
  @ApiOkResponse({ type: MemoryReviewResponseDto })
  @ApiNotFoundResponse({ description: 'No such memory for this caller' })
  @ApiForbiddenResponse(NOT_THE_TEAM)
  @ApiConflictResponse({
    description:
      'It was merged or closed meanwhile, or it is in a pull request a person pushed to, which Spotlight no longer changes',
  })
  async reject(
    @Param('teamId') teamId: string,
    @Param('taskId') taskId: string,
    @Param('runId') runId: string,
    @Param('memoryId') memoryId: string,
    @CurrentUser() user: AuthenticatedUser,
  ): Promise<MemoryReviewResponseDto> {
    await this.commandBus.execute<RejectMemoryCommand, void>(
      new RejectMemoryCommand(teamId, taskId, runId, memoryId, user.id),
    );

    return this.reviewOf(teamId, taskId, runId, user.id);
  }

  private async reviewOf(
    teamId: string,
    taskId: string,
    runId: string,
    viewerId: string,
  ): Promise<MemoryReviewResponseDto> {
    const found = await this.queryBus.execute<
      ReadMemoryReviewQuery,
      MemoryReviewDto | null
    >(new ReadMemoryReviewQuery(teamId, taskId, runId, viewerId));

    if (!found) {
      throw new NotFoundException(
        `Run ${runId} of task ${taskId} has no memories to review.`,
      );
    }

    return new MemoryReviewResponseDto(found);
  }
}
