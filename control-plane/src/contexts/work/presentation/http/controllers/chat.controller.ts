import {
  BadRequestException,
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
  ApiBody,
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
  DecideChatApprovalCommand,
  DismissProposalCommand,
  RestoreProposalCommand,
  SendChatMessageCommand,
  ReplyInThreadCommand,
  StartThreadCommand,
  StartChatCommand,
  StopChatCommand,
} from '@work/application/commands/chat.commands';
import type { ChatDto, ChatSummaryDto } from '@work/application/dto/chat.dto';
import type { ListChangesDto } from '@work/application/dto/list-changes.dto';
import type {
  JournalledRunDto,
  RunJournalDto,
} from '@work/application/dto/run-journal.dto';
import {
  ListChatJournalRunsQuery,
  ListChatsQuery,
  ReadChatJournalQuery,
  ReadChatQuery,
  ListThreadsQuery,
  ReadMainChatQuery,
} from '@work/application/queries/chat.queries';
import { ReadChatChangesQuery } from '@work/application/queries/read-chat-changes.query';
import {
  DecideChatApprovalRequestDto,
  SendChatMessageRequestDto,
  ReplyInThreadRequestDto,
  StartThreadRequestDto,
  StartChatRequestDto,
} from '@work/presentation/http/dto/chat.request.dto';
import {
  ChatChangesResponseDto,
  ChatResponseDto,
  ChatSummaryPageResponseDto,
  ChatSummaryResponseDto,
} from '@work/presentation/http/dto/chat.response.dto';
import { DismissProposalRequestDto } from '@work/presentation/http/dto/dismiss-proposal.request.dto';
import {
  JournalledRunResponseDto,
  RunJournalResponseDto,
} from '@work/presentation/http/dto/run-journal.response.dto';
import {
  listChangesOf,
  SINCE_QUERY,
} from '@work/presentation/http/list-changes';
import { agentInput } from '@work/presentation/http/mappers/agent-input';
import { ChatHttpMapper } from '@work/presentation/http/mappers/chat.http.mapper';
import { choiceInput } from '@work/presentation/http/mappers/choice-input';
import { clientIdInput } from '@work/presentation/http/mappers/client-id-input';
import { editsInput } from '@work/presentation/http/mappers/edits-input';
import { idsInput } from '@work/presentation/http/mappers/ids-input';
import { RunJournalHttpMapper } from '@work/presentation/http/mappers/run-journal.http.mapper';
import { timeZoneInput } from '@work/presentation/http/mappers/time-zone-input';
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
  @ApiQuery({
    name: 'agent',
    required: false,
    type: String,
    description:
      'Only the chats with this agent. The team’s oldest agent also has the chats that name none',
  })
  @ApiPageQuery()
  @ApiOkResponse({ type: ChatSummaryPageResponseDto })
  @ApiNotFoundResponse({ description: 'No such team for this caller' })
  async list(
    @Param('teamId') teamId: string,
    @Query('search') search: string | undefined,
    @Query('agent') agent: string | undefined,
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
        agent ?? null,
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
    summary: 'Start a private chat with an agent of the team',
  })
  @ApiCreatedResponse({ type: ChatResponseDto })
  @ApiBadRequestResponse({
    description: 'No agent, or a model or effort that is not text',
  })
  @ApiNotFoundResponse({ description: 'No such team or agent for this caller' })
  @ApiUnprocessableEntityResponse({
    description: 'An unknown harness, model, effort or repository',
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
        agentInput(body.agentId),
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
        timeZoneInput(body.timeZone),
      ),
    );

    if (!nonEmpty(chatId)) {
      throw new NotFoundException();
    }

    return this.read(teamId, chatId, user);
  }

  @Get('changes')
  @ApiOperation({
    operationId: 'readChatChanges',
    summary:
      'The caller’s chats that changed since a position, or the first page of them',
  })
  @ApiQuery(SINCE_QUERY)
  @ApiOkResponse({ type: ChatChangesResponseDto })
  @ApiNotFoundResponse({ description: 'No such team for this caller' })
  async chatChanges(
    @Param('teamId') teamId: string,
    @Query('since') since: string | undefined,
    @CurrentUser() user: AuthenticatedUser,
  ): Promise<ListChangesDto<ChatSummaryResponseDto>> {
    const changes = await this.queryBus.execute<
      ReadChatChangesQuery,
      ListChangesDto<ChatSummaryDto> | null
    >(new ReadChatChangesQuery(teamId, user.id, since ?? null));

    if (!changes) {
      throw new NotFoundException();
    }

    return listChangesOf(changes, (each) =>
      ChatHttpMapper.summaryToResponse(each),
    );
  }

  @Get('main/:agentId')
  @ApiOperation({
    operationId: 'readMainChat',
    summary: 'The chat of an agent with its whole team',
  })
  @ApiParam({ name: 'agentId', type: String })
  @ApiOkResponse({ type: ChatResponseDto })
  @ApiNotFoundResponse({
    description: 'No such agent, or the caller is not on its team',
  })
  async main(
    @Param('teamId') teamId: string,
    @Param('agentId') agentId: string,
    @CurrentUser() user: AuthenticatedUser,
  ): Promise<ChatResponseDto> {
    const chat = await this.queryBus.execute<ReadMainChatQuery, ChatDto | null>(
      new ReadMainChatQuery(teamId, agentId, user.id),
    );

    if (!chat) {
      throw new NotFoundException();
    }

    return ChatHttpMapper.toResponse(chat);
  }

  @Get('main/:agentId/threads')
  @ApiOperation({
    operationId: 'listThreads',
    summary: 'The threads of an agent with its team, latest first',
    description:
      'A thread that an agent has for a question of a task is in the list once a person wrote in it.',
  })
  @ApiParam({ name: 'agentId', type: String })
  @ApiPageQuery()
  @ApiOkResponse({ type: ChatSummaryPageResponseDto })
  @ApiNotFoundResponse({
    description: 'No such agent, or the caller is not on its team',
  })
  async threads(
    @Param('teamId') teamId: string,
    @Param('agentId') agentId: string,
    @Query('before') before: string | undefined,
    @Query('limit') limit: string | undefined,
    @CurrentUser() user: AuthenticatedUser,
  ): Promise<Page<ChatSummaryResponseDto>> {
    const threads = await this.queryBus.execute<
      ListThreadsQuery,
      Page<ChatSummaryDto> | null
    >(
      new ListThreadsQuery(
        teamId,
        agentId,
        user.id,
        pageRequestOf(before, limit),
      ),
    );

    if (!threads) {
      throw new NotFoundException();
    }

    return mapPage(threads, (each) => ChatHttpMapper.summaryToResponse(each));
  }

  @Post('main/:agentId/threads')
  @ApiOperation({
    operationId: 'replyInThread',
    summary:
      'Reply to a message of an agent’s main chat. The first reply starts its thread',
  })
  @ApiParam({ name: 'agentId', type: String })
  @ApiCreatedResponse({ type: ChatResponseDto })
  @ApiBadRequestResponse({ description: 'A position that is not a number' })
  @ApiNotFoundResponse({
    description: 'No such agent or message, or the caller is not on its team',
  })
  async replyInThread(
    @Param('teamId') teamId: string,
    @Param('agentId') agentId: string,
    @Body() body: ReplyInThreadRequestDto,
    @CurrentUser() user: AuthenticatedUser,
  ): Promise<ChatResponseDto> {
    if (!Number.isInteger(body.position)) {
      throw new BadRequestException('position must be a whole number');
    }

    const chatId = await this.commandBus.execute<ReplyInThreadCommand, string>(
      new ReplyInThreadCommand(
        teamId,
        agentId,
        body.position,
        user.id,
        body.body ?? '',
        idsInput(body.attachments),
        timeZoneInput(body.timeZone),
        clientIdInput(body.id),
      ),
    );

    return this.read(teamId, chatId, user);
  }

  @Post('main/:agentId/threads/new')
  @ApiOperation({
    operationId: 'startThread',
    summary: 'Start a thread of an agent with its team',
  })
  @ApiParam({ name: 'agentId', type: String })
  @ApiCreatedResponse({ type: ChatResponseDto })
  @ApiNotFoundResponse({
    description: 'No such agent, or the caller is not on its team',
  })
  async startThread(
    @Param('teamId') teamId: string,
    @Param('agentId') agentId: string,
    @Body() body: StartThreadRequestDto,
    @CurrentUser() user: AuthenticatedUser,
  ): Promise<ChatResponseDto> {
    const chatId = await this.commandBus.execute<StartThreadCommand, string>(
      new StartThreadCommand(
        teamId,
        agentId,
        user.id,
        body.body ?? '',
        idsInput(body.attachments),
        timeZoneInput(body.timeZone),
      ),
    );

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
        clientIdInput(body.id),
        timeZoneInput(body.timeZone),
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

  @Post(':chatId/approvals/:position/decision')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({
    operationId: 'decideChatApproval',
    summary: 'Approve or dismiss a tool call the agent asked about',
  })
  @ApiParam({ name: 'chatId', type: String })
  @ApiParam({ name: 'position', type: Number })
  @ApiNoContentResponse({ description: 'The agent hears the decision' })
  @ApiBadRequestResponse({
    description: 'The call can’t run with these inputs',
  })
  @ApiNotFoundResponse({ description: 'No such chat or request' })
  @ApiConflictResponse({ description: 'The request is already decided' })
  @ApiForbiddenResponse({
    description:
      'The caller is not a member of the team, nor a workspace admin',
  })
  async decide(
    @Param('teamId') teamId: string,
    @Param('chatId') chatId: string,
    @Param('position', ParseIntPipe) position: number,
    @CurrentUser() user: AuthenticatedUser,
    @Body() body: DecideChatApprovalRequestDto,
  ): Promise<void> {
    if (typeof body.approve !== 'boolean') {
      throw new BadRequestException('Field approve is required.');
    }

    await this.commandBus.execute(
      new DecideChatApprovalCommand(
        teamId,
        chatId,
        position,
        user.id,
        body.approve ? 'approved' : 'dismissed',
        body.body ?? '',
        editsInput(body.inputs),
      ),
    );
  }

  @ApiBody({ type: DismissProposalRequestDto, required: false })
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
    @Body() body?: DismissProposalRequestDto,
  ): Promise<void> {
    await this.commandBus.execute(
      new DismissProposalCommand(
        teamId,
        chatId,
        position,
        user.id,
        choiceInput(body?.because, 'because') ?? null,
      ),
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
