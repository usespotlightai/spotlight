import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  NotFoundException,
  Param,
  ParseIntPipe,
  Post,
  Query,
} from '@nestjs/common';
import { CommandBus, QueryBus } from '@nestjs/cqrs';
import {
  ApiBadRequestResponse,
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiForbiddenResponse,
  ApiNoContentResponse,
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
import { mapPage, type Page } from '@shared-kernel/application/dto/page.dto';
import { nonEmpty } from '@shared-kernel/domain/non-empty';
import {
  AcceptProposalCommand,
  DismissProposalCommand,
  RestoreProposalCommand,
  SendChatMessageCommand,
  StartChatCommand,
  StopChatCommand,
} from '@work/application/commands/chat.commands';
import type { ChatDto, ChatSummaryDto } from '@work/application/dto/chat.dto';
import type {
  JournalledRunDto,
  RunJournalDto,
} from '@work/application/dto/run-journal.dto';
import {
  ListChatJournalRunsQuery,
  ListChatsQuery,
  ReadChatJournalQuery,
  ReadChatQuery,
} from '@work/application/queries/chat.queries';
import {
  SendChatMessageRequestDto,
  StartChatRequestDto,
} from '@work/presentation/http/dto/chat.request.dto';
import {
  ChatResponseDto,
  ChatSummaryPageResponseDto,
  ChatSummaryResponseDto,
} from '@work/presentation/http/dto/chat.response.dto';
import {
  JournalledRunResponseDto,
  RunJournalResponseDto,
} from '@work/presentation/http/dto/run-journal.response.dto';
import { ChatHttpMapper } from '@work/presentation/http/mappers/chat.http.mapper';
import { choiceInput } from '@work/presentation/http/mappers/choice-input';
import { idsInput } from '@work/presentation/http/mappers/ids-input';
import { RunJournalHttpMapper } from '@work/presentation/http/mappers/run-journal.http.mapper';
import { setupInput } from '@work/presentation/http/mappers/setup-input';
import { ApiPageQuery, pageRequestOf } from '@work/presentation/http/paging';

@ApiTags('chats')
@ApiUnauthorizedResponse({ description: 'No valid session' })
@ApiParam({
  name: 'teamId',
  type: String,
  example: '9c2e6d5a-1f47-4c8b-9a3d-2b7e5f0c1d84',
})
@Controller('teams/:teamId/chats')
export class ChatController {
  constructor(
    private readonly queryBus: QueryBus,
    private readonly commandBus: CommandBus,
  ) {}

  @Get()
  @ApiOperation({
    operationId: 'listChats',
    summary:
      'The chats the caller has started with the team’s agent, latest first',
  })
  @ApiQuery({
    name: 'search',
    required: false,
    type: String,
    description:
      'Only the chats whose title holds each word, in any case. At most 200 characters',
  })
  @ApiPageQuery()
  @ApiOkResponse({ type: ChatSummaryPageResponseDto })
  @ApiNotFoundResponse({ description: 'No such team for this caller' })
  async list(
    @Param('teamId') teamId: string,
    @Query('search') search: string | undefined,
    @Query('before') before: string | undefined,
    @Query('limit') limit: string | undefined,
    @CurrentUser() user: AuthenticatedUser,
  ): Promise<Page<ChatSummaryResponseDto>> {
    const chats = await this.queryBus.execute<
      ListChatsQuery,
      Page<ChatSummaryDto> | null
    >(
      new ListChatsQuery(
        teamId,
        user.id,
        pageRequestOf(before, limit),
        search ?? null,
      ),
    );

    if (!chats) {
      throw new NotFoundException();
    }

    return mapPage(chats, (each) => ChatHttpMapper.summaryToResponse(each));
  }

  @Post()
  @ApiOperation({
    operationId: 'startChat',
    summary: 'Start planning with the team’s agent',
  })
  @ApiCreatedResponse({ type: ChatResponseDto })
  @ApiBadRequestResponse({
    description:
      'A model or effort that is not text, or a setup without a repository and a folder',
  })
  @ApiNotFoundResponse({ description: 'No such team for this caller' })
  @ApiUnprocessableEntityResponse({
    description:
      'An unknown harness, model, effort or repository, or a setup the GitHub App cannot access or no host can run',
  })
  async start(
    @Param('teamId') teamId: string,
    @Body() body: StartChatRequestDto,
    @CurrentUser() user: AuthenticatedUser,
  ): Promise<ChatResponseDto> {
    const chatId = await this.commandBus.execute<
      StartChatCommand,
      string | null
    >(
      new StartChatCommand(
        teamId,
        user.id,
        body.harness,
        choiceInput(body.model, 'model') ?? null,
        choiceInput(body.effort, 'effort') ?? null,
        Array.isArray(body.repositories) ? body.repositories : [],
        body.body ?? '',
        idsInput(body.attachments),
        idsInput(body.traces),
        typeof body.targetStation === 'string' && body.targetStation.trim()
          ? body.targetStation.trim()
          : null,
        setupInput(body.setup),
      ),
    );

    if (!nonEmpty(chatId)) {
      throw new NotFoundException();
    }

    return this.read(teamId, chatId, user);
  }

  @Get(':chatId')
  @ApiOperation({
    operationId: 'readChat',
    summary: 'A chat, with all its messages and proposals',
  })
  @ApiParam({ name: 'chatId', type: String })
  @ApiOkResponse({ type: ChatResponseDto })
  @ApiNotFoundResponse({ description: 'No such chat for this caller' })
  async read(
    @Param('teamId') teamId: string,
    @Param('chatId') chatId: string,
    @CurrentUser() user: AuthenticatedUser,
  ): Promise<ChatResponseDto> {
    const chat = await this.queryBus.execute<ReadChatQuery, ChatDto | null>(
      new ReadChatQuery(teamId, chatId, user.id),
    );

    if (!chat) {
      throw new NotFoundException();
    }

    return ChatHttpMapper.toResponse(chat);
  }

  @Get(':chatId/journal')
  @ApiOperation({
    operationId: 'listChatJournalRuns',
    summary: 'The runs of a chat that have a journal, oldest first',
  })
  @ApiParam({ name: 'chatId', type: String })
  @ApiOkResponse({ type: JournalledRunResponseDto, isArray: true })
  @ApiNotFoundResponse({ description: 'No such chat for this caller' })
  async journalRuns(
    @Param('teamId') teamId: string,
    @Param('chatId') chatId: string,
    @CurrentUser() user: AuthenticatedUser,
  ): Promise<JournalledRunResponseDto[]> {
    const runs = await this.queryBus.execute<
      ListChatJournalRunsQuery,
      JournalledRunDto[] | null
    >(new ListChatJournalRunsQuery(teamId, chatId, user.id));

    if (!runs) {
      throw new NotFoundException();
    }

    return runs.map((each) => RunJournalHttpMapper.runToResponse(each));
  }

  @Get(':chatId/journal/:runId')
  @ApiOperation({
    operationId: 'readChatJournal',
    summary: 'What the agent did and wrote in one run of a chat, per attempt',
  })
  @ApiParam({ name: 'chatId', type: String })
  @ApiParam({ name: 'runId', type: String })
  @ApiOkResponse({ type: RunJournalResponseDto, isArray: true })
  @ApiNotFoundResponse({ description: 'No such chat for this caller' })
  async journal(
    @Param('teamId') teamId: string,
    @Param('chatId') chatId: string,
    @Param('runId') runId: string,
    @CurrentUser() user: AuthenticatedUser,
  ): Promise<RunJournalResponseDto[]> {
    const journals = await this.queryBus.execute<
      ReadChatJournalQuery,
      RunJournalDto[] | null
    >(new ReadChatJournalQuery(teamId, chatId, runId, user.id));

    if (!journals) {
      throw new NotFoundException();
    }

    return journals.map((each) => RunJournalHttpMapper.toResponse(each));
  }

  @Post(':chatId/messages')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({
    operationId: 'sendChatMessage',
    summary: 'Send a message to the agent in a chat',
  })
  @ApiParam({ name: 'chatId', type: String })
  @ApiNoContentResponse({ description: 'The agent gets the message' })
  @ApiBadRequestResponse({ description: 'A model or effort that is not text' })
  @ApiNotFoundResponse({ description: 'No such chat for this caller' })
  @ApiUnprocessableEntityResponse({ description: 'An unknown model or effort' })
  async sendChatMessage(
    @Param('teamId') teamId: string,
    @Param('chatId') chatId: string,
    @Body() body: SendChatMessageRequestDto,
    @CurrentUser() user: AuthenticatedUser,
  ): Promise<void> {
    await this.commandBus.execute(
      new SendChatMessageCommand(
        teamId,
        chatId,
        user.id,
        body.body ?? '',
        idsInput(body.attachments),
        idsInput(body.traces),
        choiceInput(body.model, 'model'),
        choiceInput(body.effort, 'effort'),
      ),
    );
  }

  @Post(':chatId/stop')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({
    operationId: 'stopChat',
    summary: 'Stop the agent answering in a chat',
  })
  @ApiParam({ name: 'chatId', type: String })
  @ApiNoContentResponse({ description: 'The agent received a stop request' })
  @ApiNotFoundResponse({ description: 'No such chat for this caller' })
  @ApiConflictResponse({ description: 'The agent is not answering' })
  async stop(
    @Param('teamId') teamId: string,
    @Param('chatId') chatId: string,
    @CurrentUser() user: AuthenticatedUser,
  ): Promise<void> {
    await this.commandBus.execute(new StopChatCommand(teamId, chatId, user.id));
  }

  @Post(':chatId/proposals/:position/acceptance')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({
    operationId: 'acceptProposal',
    summary: 'Accept a task the agent proposed, so it is created',
  })
  @ApiParam({ name: 'chatId', type: String })
  @ApiParam({ name: 'position', type: Number })
  @ApiNoContentResponse({ description: 'The task is being created' })
  @ApiNotFoundResponse({ description: 'No such chat for this caller' })
  @ApiConflictResponse({ description: 'The proposal is already decided' })
  @ApiForbiddenResponse({
    description:
      'The caller is not a member of the team, nor a workspace admin',
  })
  async accept(
    @Param('teamId') teamId: string,
    @Param('chatId') chatId: string,
    @Param('position', ParseIntPipe) position: number,
    @CurrentUser() user: AuthenticatedUser,
  ): Promise<void> {
    await this.commandBus.execute(
      new AcceptProposalCommand(teamId, chatId, position, user.id),
    );
  }

  @Post(':chatId/proposals/:position/dismissal')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({
    operationId: 'dismissProposal',
    summary: 'Turn down a task the agent proposed',
  })
  @ApiParam({ name: 'chatId', type: String })
  @ApiParam({ name: 'position', type: Number })
  @ApiNoContentResponse({ description: 'The proposal was dismissed' })
  @ApiNotFoundResponse({ description: 'No such chat for this caller' })
  @ApiConflictResponse({ description: 'The proposal is already decided' })
  async dismiss(
    @Param('teamId') teamId: string,
    @Param('chatId') chatId: string,
    @Param('position', ParseIntPipe) position: number,
    @CurrentUser() user: AuthenticatedUser,
  ): Promise<void> {
    await this.commandBus.execute(
      new DismissProposalCommand(teamId, chatId, position, user.id),
    );
  }

  @Delete(':chatId/proposals/:position/dismissal')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({
    operationId: 'restoreProposal',
    summary: 'Open again a task proposal that was dismissed or replaced',
  })
  @ApiParam({ name: 'chatId', type: String })
  @ApiParam({ name: 'position', type: Number })
  @ApiNoContentResponse({ description: 'The proposal is open again' })
  @ApiNotFoundResponse({ description: 'No such chat for this caller' })
  @ApiConflictResponse({
    description: 'The proposal is not dismissed or replaced',
  })
  async restore(
    @Param('teamId') teamId: string,
    @Param('chatId') chatId: string,
    @Param('position', ParseIntPipe) position: number,
    @CurrentUser() user: AuthenticatedUser,
  ): Promise<void> {
    await this.commandBus.execute(
      new RestoreProposalCommand(teamId, chatId, position, user.id),
    );
  }
}
