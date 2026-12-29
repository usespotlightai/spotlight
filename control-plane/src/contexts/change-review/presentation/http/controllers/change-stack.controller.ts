import { AnswerQuestionCommand } from '@change-review/application/commands/answer-question.command';
import { DraftViewedChangeStacksCommand } from '@change-review/application/commands/draft-viewed-change-stacks.command';
import { GenerateChangeStackAgainCommand } from '@change-review/application/commands/generate-change-stack-again.command';
import type {
  ChangeStackDto,
  LatestChangeStackDto,
  QuestionAnswerDto,
  ChangeStacksDto,
} from '@change-review/application/dto/change-stack.dto';
import { ListRunChangeStacksQuery } from '@change-review/application/queries/list-run-change-stacks.query';
import { ListTaskChangeStacksQuery } from '@change-review/application/queries/list-task-change-stacks.query';
import { ReadChangeStackQuery } from '@change-review/application/queries/read-change-stack.query';
import { ReadQuestionAnswerQuery } from '@change-review/application/queries/read-question-answer.query';
import { ReadTaskChangeStackQuery } from '@change-review/application/queries/read-task-change-stack.query';
import { RUN_CHANGE_STACKS } from '@change-review/presentation/http/change-stack-routes';
import {
  AnswerQuestionRequestDto,
  ChangeStackResponseDto,
  LatestChangeStackResponseDto,
  NewestChangeStackResponseDto,
  QuestionAnswerResponseDto,
  ChangeStacksResponseDto,
  StackWaitResponseDto,
} from '@change-review/presentation/http/dto/change-stack.response.dto';
import { ChangeStackHttpMapper } from '@change-review/presentation/http/mappers/change-stack.http.mapper';
import { generatingOf } from '@change-review/presentation/http/mappers/generating-stacks';
import {
  BadRequestException,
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
  ApiBadRequestResponse,
  ApiBody,
  ApiConflictResponse,
  ApiCreatedResponse,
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

const replyIn = (body: AnswerQuestionRequestDto | undefined): string | null => {
  const reply: unknown = body?.reply;

  if (reply === null || typeof reply === 'string') {
    return reply;
  }

  throw new BadRequestException(
    'reply must be the answer in words, or null to say you do not know.',
  );
};

const askedIn = (body: AnswerQuestionRequestDto): string | null => {
  const asked: unknown = body.asked ?? null;

  if (asked === null || typeof asked === 'string') {
    return asked;
  }

  throw new BadRequestException('asked must be the question as it was read.');
};

@ApiTags('change-stacks')
@ApiUnauthorizedResponse({ description: 'No valid session' })
@ApiParam({ name: 'teamId', type: String })
@Controller('teams/:teamId')
export class ChangeStackController {
  constructor(
    private readonly queryBus: QueryBus,
    private readonly commandBus: CommandBus,
  ) {}

  @Get(RUN_CHANGE_STACKS)
  @ApiOperation({
    operationId: 'listRunChangeStacks',
    summary:
      'The change stacks that Spotlight generated from what a run changed, newest first',
  })
  @ApiParam({ name: 'runId', type: String })
  @ApiOkResponse({ type: ChangeStacksResponseDto })
  @ApiNotFoundResponse({ description: 'No such run for this caller' })
  async changeStacks(
    @Param('teamId') teamId: string,
    @Param('runId') runId: string,
    @CurrentUser() user: AuthenticatedUser,
  ): Promise<ChangeStacksResponseDto> {
    const found = await this.queryBus.execute<
      ListRunChangeStacksQuery,
      ChangeStacksDto | null
    >(new ListRunChangeStacksQuery(teamId, runId, user.id));

    if (!found) {
      throw new NotFoundException(`Run ${runId} not found.`);
    }

    await this.draftShown(found.stacks);

    return ChangeStackHttpMapper.toResponse(found);
  }

  @Get('tasks/:taskId/change-stacks')
  @ApiOperation({
    operationId: 'listTaskChangeStacks',
    summary: 'The newest change stack of each repository',
  })
  @ApiParam({ name: 'taskId', type: String })
  @ApiOkResponse({ type: ChangeStacksResponseDto })
  @ApiNotFoundResponse({ description: 'No such task for this caller' })
  async taskChangeStacks(
    @Param('teamId') teamId: string,
    @Param('taskId') taskId: string,
    @CurrentUser() user: AuthenticatedUser,
  ): Promise<ChangeStacksResponseDto> {
    const found = await this.queryBus.execute<
      ListTaskChangeStacksQuery,
      ChangeStacksDto | null
    >(new ListTaskChangeStacksQuery(teamId, taskId, user.id));

    if (!found) {
      throw new NotFoundException(`Task ${taskId} not found.`);
    }

    await this.draftShown(found.stacks);

    return ChangeStackHttpMapper.toResponse(found);
  }

  @Get('change-stacks/:stackId')
  @ApiOperation({
    operationId: 'readChangeStack',
    summary: 'A change stack, also after a newer one took its place',
  })
  @ApiParam({ name: 'stackId', type: String })
  @ApiOkResponse({ type: ChangeStackResponseDto })
  @ApiNotFoundResponse({ description: 'No such change stack for this caller' })
  async changeStack(
    @Param('teamId') teamId: string,
    @Param('stackId') stackId: string,
    @CurrentUser() user: AuthenticatedUser,
  ): Promise<ChangeStackResponseDto> {
    const found = await this.shown(teamId, stackId, user);

    await this.draftShown([found]);

    return ChangeStackHttpMapper.toStack(found);
  }

  @Post('change-stacks/:stackId/generate-again')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    operationId: 'generateChangeStackAgain',
    summary: 'Generate a failed change stack again',
    description:
      'Uses at most one new session. If another change stack of the same change is ready, Spotlight reuses its layers without a session. If the new session fails, Spotlight does not start another one. Read the change stack again to see the outcome.',
  })
  @ApiParam({ name: 'stackId', type: String })
  @ApiOkResponse({
    type: ChangeStackResponseDto,
    description: 'The change stack, which is generating again',
  })
  @ApiForbiddenResponse({
    description:
      'Only team members and workspace admins can generate a change stack again',
  })
  @ApiNotFoundResponse({ description: 'No such change stack for this caller' })
  @ApiConflictResponse({
    description:
      'The stack is already generating or ready, or its change is too large',
  })
  async generateAgain(
    @Param('teamId') teamId: string,
    @Param('stackId') stackId: string,
    @CurrentUser() user: AuthenticatedUser,
  ): Promise<ChangeStackResponseDto> {
    await this.commandBus.execute<GenerateChangeStackAgainCommand, void>(
      new GenerateChangeStackAgainCommand(teamId, stackId, user.id),
    );

    return ChangeStackHttpMapper.toStack(
      await this.shown(teamId, stackId, user),
    );
  }

  private async shown(
    teamId: string,
    stackId: string,
    user: AuthenticatedUser,
  ): Promise<ChangeStackDto> {
    const found = await this.queryBus.execute<
      ReadChangeStackQuery,
      ChangeStackDto | null
    >(new ReadChangeStackQuery(teamId, stackId, user.id));

    if (!found) {
      throw new NotFoundException(`Change stack ${stackId} not found.`);
    }

    return found;
  }

  private async draftShown(shown: readonly ChangeStackDto[]): Promise<void> {
    await this.commandBus.execute<DraftViewedChangeStacksCommand, void>(
      new DraftViewedChangeStacksCommand(generatingOf(shown)),
    );
  }

  @Post('change-stacks/:stackId/questions/:questionId/answers')
  @ApiOperation({
    operationId: 'answerStackQuestion',
    summary:
      'Answer a question about a layer of a change stack. The reply comes back with the expected answer and a pending grade; a session grades it against the expected answer shortly after',
  })
  @ApiParam({ name: 'stackId', type: String })
  @ApiParam({ name: 'questionId', type: String })
  @ApiBody({ type: AnswerQuestionRequestDto })
  @ApiCreatedResponse({ type: QuestionAnswerResponseDto })
  @ApiForbiddenResponse({
    description:
      'The caller is not a member of the team, nor a workspace admin',
  })
  @ApiBadRequestResponse({
    description:
      'The reply is not words or null, it is too long, or the question it names is not words',
  })
  @ApiNotFoundResponse({
    description: 'No such change stack or question for this caller',
  })
  @ApiConflictResponse({
    description:
      'The caller already answered it, or the stack asks another question in its place since the caller read it',
  })
  async answer(
    @Param('teamId') teamId: string,
    @Param('stackId') stackId: string,
    @Param('questionId') questionId: string,
    @Body() body: AnswerQuestionRequestDto,
    @CurrentUser() user: AuthenticatedUser,
  ): Promise<QuestionAnswerResponseDto> {
    await this.commandBus.execute<AnswerQuestionCommand, void>(
      new AnswerQuestionCommand(
        teamId,
        stackId,
        questionId,
        user.id,
        replyIn(body),
        askedIn(body),
      ),
    );
    const answered = await this.queryBus.execute<
      ReadQuestionAnswerQuery,
      QuestionAnswerDto | null
    >(new ReadQuestionAnswerQuery(teamId, stackId, questionId, user.id));

    if (!answered) {
      throw new NotFoundException(`Change stack ${stackId} not found.`);
    }

    return ChangeStackHttpMapper.toAnswer(answered);
  }

  @Get('tasks/:taskId/change-stack')
  @ApiOperation({
    operationId: 'readTaskChangeStack',
    summary: 'The newest change stack generated for a task',
  })
  @ApiParam({ name: 'taskId', type: String })
  @ApiOkResponse({ type: NewestChangeStackResponseDto })
  async taskChangeStack(
    @Param('teamId') teamId: string,
    @Param('taskId') taskId: string,
    @CurrentUser() user: AuthenticatedUser,
  ): Promise<NewestChangeStackResponseDto> {
    const latest = await this.queryBus.execute<
      ReadTaskChangeStackQuery,
      LatestChangeStackDto | null
    >(new ReadTaskChangeStackQuery(teamId, taskId, user.id));

    return new NewestChangeStackResponseDto(
      latest &&
        new LatestChangeStackResponseDto(
          latest.repository,
          latest.state,
          latest.checkStatus,
          latest.added,
          latest.removed,
          latest.waitsFor && new StackWaitResponseDto(latest.waitsFor),
        ),
    );
  }
}
