import {
  Body,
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
  ApiNoContentResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import type { AuthenticatedUser } from '@platform/http/authenticated-user';
import { CurrentUser } from '@platform/http/decorators/current-user.decorator';
import {
  DecideGoalCommand,
  type GoalDecision,
  type SeenGoalTerms,
} from '@work/application/commands/decide-goal.command';
import type { GoalDto } from '@work/application/dto/goal.dto';
import {
  ListGoalsQuery,
  ReadGoalQuery,
} from '@work/application/queries/goal.queries';
import { SeenGoalTermsRequestDto } from '@work/presentation/http/dto/goal.request.dto';
import { GoalResponseDto } from '@work/presentation/http/dto/goal.response.dto';

// What is missing breaks a rule of the terms, which says so.
const seenIn = (body: SeenGoalTermsRequestDto): SeenGoalTerms => ({
  doneWhen: body.doneWhen ?? '',
  lineIds: body.lineIds ?? [],
  budgetDollars: body.budgetDollars ?? 0,
});

@ApiTags('goals')
@ApiUnauthorizedResponse({ description: 'No valid session' })
@ApiParam({ name: 'teamId', type: String })
@Controller('teams/:teamId/goals')
export class GoalController {
  constructor(
    private readonly queryBus: QueryBus,
    private readonly commandBus: CommandBus,
  ) {}

  @Get()
  @ApiOperation({
    operationId: 'listGoals',
    summary: 'The goals of a team, newest first',
  })
  @ApiOkResponse({ type: [GoalResponseDto] })
  async list(
    @Param('teamId') teamId: string,
    @CurrentUser() user: AuthenticatedUser,
  ): Promise<GoalResponseDto[]> {
    const found = await this.queryBus.execute<ListGoalsQuery, GoalDto[]>(
      new ListGoalsQuery(teamId, user.id),
    );

    return found.map((each) => new GoalResponseDto(each));
  }

  @Get(':goalId')
  @ApiOperation({
    operationId: 'readGoal',
    summary: 'One goal with its tasks',
  })
  @ApiOkResponse({ type: GoalResponseDto })
  @ApiNotFoundResponse({ description: 'No such goal for this caller' })
  async read(
    @Param('teamId') teamId: string,
    @Param('goalId') goalId: string,
    @CurrentUser() user: AuthenticatedUser,
  ): Promise<GoalResponseDto> {
    const found = await this.queryBus.execute<ReadGoalQuery, GoalDto | null>(
      new ReadGoalQuery(teamId, goalId, user.id),
    );

    if (!found) {
      throw new NotFoundException();
    }

    return new GoalResponseDto(found);
  }

  @Post(':goalId/approve')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({
    operationId: 'approveGoal',
    summary: 'Approve a goal, so that its agent starts its tasks',
  })
  @ApiNoContentResponse({ description: 'Decided' })
  @ApiNotFoundResponse({ description: 'No such goal for this caller' })
  @ApiConflictResponse({ description: 'The goal changed or was decided' })
  approve(
    @Param('teamId') teamId: string,
    @Param('goalId') goalId: string,
    @Body() body: SeenGoalTermsRequestDto,
    @CurrentUser() user: AuthenticatedUser,
  ): Promise<void> {
    return this.decide(teamId, goalId, user, {
      kind: 'approve',
      terms: seenIn(body),
    });
  }

  @Post(':goalId/dismiss')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({
    operationId: 'dismissGoal',
    summary: 'Turn a proposed goal down',
  })
  @ApiNoContentResponse({ description: 'Decided' })
  @ApiNotFoundResponse({ description: 'No such goal for this caller' })
  @ApiConflictResponse({ description: 'The goal changed or was decided' })
  dismiss(
    @Param('teamId') teamId: string,
    @Param('goalId') goalId: string,
    @CurrentUser() user: AuthenticatedUser,
  ): Promise<void> {
    return this.decide(teamId, goalId, user, { kind: 'dismiss' });
  }

  @Post(':goalId/terms/approve')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({
    operationId: 'approveGoalTerms',
    summary: 'Approve the other terms that its agent asks for',
  })
  @ApiNoContentResponse({ description: 'Decided' })
  @ApiNotFoundResponse({ description: 'No such goal for this caller' })
  @ApiConflictResponse({ description: 'The goal changed or was decided' })
  approveTerms(
    @Param('teamId') teamId: string,
    @Param('goalId') goalId: string,
    @Body() body: SeenGoalTermsRequestDto,
    @CurrentUser() user: AuthenticatedUser,
  ): Promise<void> {
    return this.decide(teamId, goalId, user, {
      kind: 'approve-terms',
      terms: seenIn(body),
    });
  }

  @Post(':goalId/terms/dismiss')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({
    operationId: 'dismissGoalTerms',
    summary: 'Turn other terms down. Its agent goes on within the old ones',
  })
  @ApiNoContentResponse({ description: 'Decided' })
  @ApiNotFoundResponse({ description: 'No such goal for this caller' })
  @ApiConflictResponse({ description: 'The goal changed or was decided' })
  dismissTerms(
    @Param('teamId') teamId: string,
    @Param('goalId') goalId: string,
    @CurrentUser() user: AuthenticatedUser,
  ): Promise<void> {
    return this.decide(teamId, goalId, user, { kind: 'dismiss-terms' });
  }

  @Post(':goalId/stop')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({
    operationId: 'stopGoal',
    summary: 'Stop a goal. Its agent starts nothing more, and open tasks go on',
  })
  @ApiNoContentResponse({ description: 'Decided' })
  @ApiNotFoundResponse({ description: 'No such goal for this caller' })
  @ApiConflictResponse({ description: 'The goal changed or was decided' })
  stop(
    @Param('teamId') teamId: string,
    @Param('goalId') goalId: string,
    @CurrentUser() user: AuthenticatedUser,
  ): Promise<void> {
    return this.decide(teamId, goalId, user, { kind: 'stop' });
  }

  @Post(':goalId/reopen')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({
    operationId: 'reopenGoal',
    summary: 'Take up an achieved or stopped goal again',
  })
  @ApiNoContentResponse({ description: 'Decided' })
  @ApiNotFoundResponse({ description: 'No such goal for this caller' })
  @ApiConflictResponse({ description: 'The goal changed or was decided' })
  reopen(
    @Param('teamId') teamId: string,
    @Param('goalId') goalId: string,
    @CurrentUser() user: AuthenticatedUser,
  ): Promise<void> {
    return this.decide(teamId, goalId, user, { kind: 'reopen' });
  }

  private async decide(
    teamId: string,
    goalId: string,
    user: AuthenticatedUser,
    decision: GoalDecision,
  ): Promise<void> {
    await this.commandBus.execute(
      new DecideGoalCommand(teamId, goalId, user.id, decision),
    );
  }
}
