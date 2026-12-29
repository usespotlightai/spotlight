import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  NotFoundException,
  Param,
  ParseEnumPipe,
  ParseIntPipe,
  Post,
  Put,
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
import { ProblemException } from '@platform/http/resources/problem.exception';
import { mapPage, type Page } from '@shared-kernel/application/dto/page.dto';
import { AddTaskCommand } from '@work/application/commands/add-task.command';
import { AssignTaskCommand } from '@work/application/commands/assign-task.command';
import { BlockTaskCommand } from '@work/application/commands/block-task.command';
import {
  AcceptTaskProposalCommand,
  DismissTaskProposalCommand,
  RestoreTaskProposalCommand,
} from '@work/application/commands/decide-task-proposal.command';
import { DeleteTaskCommand } from '@work/application/commands/delete-task.command';
import { MoveTaskCommand } from '@work/application/commands/move-task.command';
import { ResumeLineCommand } from '@work/application/commands/resume-line.command';
import { SendMessageCommand } from '@work/application/commands/send-message.command';
import {
  SendTaskMessageCommand,
  type TaskMessageSent,
} from '@work/application/commands/send-task-message.command';
import { StartTaskOverCommand } from '@work/application/commands/start-task-over.command';
import { StartTaskRunCommand } from '@work/application/commands/start-task-run.command';
import { StopRunCommand } from '@work/application/commands/stop-run.command';
import type { BoardChangesDto } from '@work/application/dto/board-changes.dto';
import type { NoteDto } from '@work/application/dto/inbox.dto';
import type { ListChangesDto } from '@work/application/dto/list-changes.dto';
import type { RunConfigDto } from '@work/application/dto/run-config.dto';
import type { RunNotesDto } from '@work/application/dto/run-notes.dto';
import type { TaskMoveDto } from '@work/application/dto/task-move.dto';
import type { TaskProposalDto } from '@work/application/dto/task-proposal.dto';
import type {
  BoardPullRequestDto,
  TaskPullRequestDto,
} from '@work/application/dto/task-pull-request.dto';
import type {
  TaskRunDto,
  TeamRunDto,
} from '@work/application/dto/task-run.dto';
import type { TaskServerDto } from '@work/application/dto/task-server.dto';
import type { TaskTraceDto } from '@work/application/dto/task-trace.dto';
import type { TaskDto } from '@work/application/dto/task.dto';
import { ListTaskMovesQuery } from '@work/application/queries/list-task-moves.query';
import { ListTaskProposalsQuery } from '@work/application/queries/list-task-proposals.query';
import {
  ListBoardPullRequestsQuery,
  ListTaskPullRequestsQuery,
} from '@work/application/queries/list-task-pull-requests.query';
import { ListTaskRunsQuery } from '@work/application/queries/list-task-runs.query';
import { ListTaskServersQuery } from '@work/application/queries/list-task-servers.query';
import {
  ListTasksQuery,
  ReadTaskQuery,
  TASK_LIST_STATES,
  type TaskListState,
} from '@work/application/queries/list-tasks.query';
import {
  ListTeamRunsQuery,
  ReadTeamRunQuery,
} from '@work/application/queries/list-team-runs.query';
import { ReadBoardChangesQuery } from '@work/application/queries/read-board-changes.query';
import { ReadRunChangesQuery } from '@work/application/queries/read-run-changes.query';
import { ReadRunConfigQuery } from '@work/application/queries/read-run-config.query';
import { ReadRunNotesQuery } from '@work/application/queries/read-run-notes.query';
import { ReadTaskNotesQuery } from '@work/application/queries/read-task-notes.query';
import { ReadTaskTraceQuery } from '@work/application/queries/read-task-trace.query';
import { AddTaskRequestDto } from '@work/presentation/http/dto/add-task.request.dto';
import { AssignTaskRequestDto } from '@work/presentation/http/dto/assign-task.request.dto';
import { BlockTaskRequestDto } from '@work/presentation/http/dto/block-task.request.dto';
import { DismissProposalRequestDto } from '@work/presentation/http/dto/dismiss-proposal.request.dto';
import { NoteResponseDto } from '@work/presentation/http/dto/inbox.response.dto';
import { MoveTaskRequestDto } from '@work/presentation/http/dto/move-task.request.dto';
import { ResumeLineRequestDto } from '@work/presentation/http/dto/resume-line.request.dto';
import { RunConfigResponseDto } from '@work/presentation/http/dto/run-config.response.dto';
import { TaskMoveResponseDto } from '@work/presentation/http/dto/task-move.response.dto';
import { TaskProposalResponseDto } from '@work/presentation/http/dto/task-proposal.response.dto';
import {
  BoardPullRequestResponseDto,
  TaskPullRequestResponseDto,
} from '@work/presentation/http/dto/task-pull-request.response.dto';
import {
  SendMessageRequestDto,
  SendTaskMessageRequestDto,
} from '@work/presentation/http/dto/task-run.request.dto';
import {
  LatestRunResponseDto,
  RunChangesResponseDto,
  RunNotesResponseDto,
  runSpendToResponse,
  RunStationResponseDto,
  TaskRunResponseDto,
  TeamRunPageResponseDto,
  TeamRunResponseDto,
} from '@work/presentation/http/dto/task-run.response.dto';
import { TaskServerResponseDto } from '@work/presentation/http/dto/task-server.response.dto';
import { TaskTraceResponseDto } from '@work/presentation/http/dto/task-trace.response.dto';
import {
  BoardChangesResponseDto,
  BoardTaskResponseDto,
  TaskPageResponseDto,
  TaskResponseDto,
} from '@work/presentation/http/dto/task.response.dto';
import {
  listChangesOf,
  SINCE_QUERY,
} from '@work/presentation/http/list-changes';
import { afterInput } from '@work/presentation/http/mappers/after-input';
import { AttachmentHttpMapper } from '@work/presentation/http/mappers/attachment.http.mapper';
import { choiceInput } from '@work/presentation/http/mappers/choice-input';
import { clientIdInput } from '@work/presentation/http/mappers/client-id-input';
import { draftGenerationInput } from '@work/presentation/http/mappers/draft-generation-input';
import { idsInput } from '@work/presentation/http/mappers/ids-input';
import { NoteHttpMapper } from '@work/presentation/http/mappers/note.http.mapper';
import { requiredIdsInput } from '@work/presentation/http/mappers/required-ids-input';
import { TaskProposalHttpMapper } from '@work/presentation/http/mappers/task-proposal.http.mapper';
import { TaskRunHttpMapper } from '@work/presentation/http/mappers/task-run.http.mapper';
import { TaskTraceHttpMapper } from '@work/presentation/http/mappers/task-trace.http.mapper';
import { TaskHttpMapper } from '@work/presentation/http/mappers/task.http.mapper';
import { ApiPageQuery, pageRequestOf } from '@work/presentation/http/paging';

@ApiTags('tasks')
@ApiUnauthorizedResponse({ description: 'No valid session' })
@ApiParam({
  name: 'teamId',
  type: String,
  example: '9c2e6d5a-1f47-4c8b-9a3d-2b7e5f0c1d84',
})
@Controller('teams/:teamId')
export class TaskController {
  constructor(
    private readonly queryBus: QueryBus,
    private readonly commandBus: CommandBus,
  ) {}

  @Get('tasks')
  @ApiOperation({
    operationId: 'listTasks',
    summary:
      'The tasks at a team’s stations in board order: every task not at a completed station, or a page of the tasks at completed stations',
  })
  @ApiQuery({
    name: 'state',
    required: false,
    enum: TASK_LIST_STATES,
    description:
      '`board` (the default) gives every task not at a completed station, in one page; `completed-station` gives a page of the tasks at completed stations',
  })
  @ApiQuery({
    name: 'lineId',
    required: false,
    type: String,
    description: 'Only the tasks on this line',
  })
  @ApiQuery({
    name: 'search',
    required: false,
    type: String,
    description:
      'Only the tasks whose title or description holds each word, in any case. At most 200 characters',
  })
  @ApiPageQuery()
  @ApiOkResponse({ type: TaskPageResponseDto })
  @ApiNotFoundResponse({ description: 'No such team for this caller' })
  async list(
    @Param('teamId') teamId: string,
    @Query('state', new ParseEnumPipe(TASK_LIST_STATES, { optional: true }))
    state: TaskListState | undefined,
    @Query('lineId') lineId: string | undefined,
    @Query('search') search: string | undefined,
    @Query('before') before: string | undefined,
    @Query('limit') limit: string | undefined,
    @CurrentUser() user: AuthenticatedUser,
  ): Promise<Page<TaskResponseDto>> {
    const tasks = await this.queryBus.execute<
      ListTasksQuery,
      Page<TaskDto> | null
    >(
      new ListTasksQuery(
        teamId,
        user.id,
        state ?? 'board',
        lineId ?? null,
        pageRequestOf(before, limit),
        search ?? null,
      ),
    );

    if (!tasks) {
      throw new NotFoundException();
    }

    return mapPage(tasks, (each) => TaskHttpMapper.toResponse(each));
  }

  @Get('board-changes')
  @ApiOperation({
    operationId: 'readBoardChanges',
    summary:
      'The tasks on the team’s board that changed since a position, or every task on the board',
  })
  @ApiQuery({
    name: 'since',
    required: false,
    type: String,
    description:
      'The `position` of the last answer. Without it, or when the changes since then are not known, the answer is the whole board',
  })
  @ApiOkResponse({ type: BoardChangesResponseDto })
  @ApiNotFoundResponse({ description: 'No such team for this caller' })
  async boardChanges(
    @Param('teamId') teamId: string,
    @Query('since') since: string | undefined,
    @CurrentUser() user: AuthenticatedUser,
  ): Promise<BoardChangesResponseDto> {
    const changes = await this.queryBus.execute<
      ReadBoardChangesQuery,
      BoardChangesDto | null
    >(new ReadBoardChangesQuery(teamId, user.id, since ?? null));

    if (!changes) {
      throw new NotFoundException();
    }

    return new BoardChangesResponseDto({
      whole: changes.whole,
      tasks: changes.tasks.map(
        (each) =>
          new BoardTaskResponseDto(
            each.rank,
            TaskHttpMapper.toResponse(each.task),
          ),
      ),
      removed: [...changes.removed],
      position: changes.position,
    });
  }

  @Get('tasks/:taskId')
  @ApiOperation({
    operationId: 'readTask',
    summary: 'One task of the team, open or completed',
  })
  @ApiParam({ name: 'taskId', type: String })
  @ApiOkResponse({ type: TaskResponseDto })
  @ApiNotFoundResponse({ description: 'No such task for this caller' })
  async read(
    @Param('teamId') teamId: string,
    @Param('taskId') taskId: string,
    @CurrentUser() user: AuthenticatedUser,
  ): Promise<TaskResponseDto> {
    return this.readBack(teamId, taskId, user);
  }

  private async readBack(
    teamId: string,
    taskId: string,
    user: AuthenticatedUser,
  ): Promise<TaskResponseDto> {
    const found = await this.queryBus.execute<ReadTaskQuery, TaskDto | null>(
      new ReadTaskQuery(teamId, taskId, user.id),
    );

    if (!found) {
      throw new NotFoundException();
    }

    return TaskHttpMapper.toResponse(found);
  }

  @Get('runs')
  @ApiOperation({
    operationId: 'listTeamRuns',
    summary: 'The runs of the team, across its stations, newest first',
  })
  @ApiQuery({
    name: 'search',
    required: false,
    type: String,
    description:
      'Only the runs whose task title holds each word, in any case, or whose id begins with it. At most 200 characters',
  })
  @ApiPageQuery()
  @ApiOkResponse({ type: TeamRunPageResponseDto })
  async teamRuns(
    @Param('teamId') teamId: string,
    @Query('search') search: string | undefined,
    @Query('before') before: string | undefined,
    @Query('limit') limit: string | undefined,
    @CurrentUser() user: AuthenticatedUser,
  ): Promise<Page<TeamRunResponseDto>> {
    const runs = await this.queryBus.execute<
      ListTeamRunsQuery,
      Page<TeamRunDto>
    >(
      new ListTeamRunsQuery(
        teamId,
        user.id,
        pageRequestOf(before, limit),
        search ?? null,
      ),
    );

    return mapPage(runs, (each) => TaskRunHttpMapper.teamToResponse(each));
  }

  @Get('run-changes')
  @ApiOperation({
    operationId: 'readRunChanges',
    summary:
      'The runs of the team that changed since a position, or the first page of its runs',
  })
  @ApiQuery(SINCE_QUERY)
  @ApiOkResponse({ type: RunChangesResponseDto })
  @ApiNotFoundResponse({ description: 'No such team for this caller' })
  async runChanges(
    @Param('teamId') teamId: string,
    @Query('since') since: string | undefined,
    @CurrentUser() user: AuthenticatedUser,
  ): Promise<ListChangesDto<TeamRunResponseDto>> {
    const changes = await this.queryBus.execute<
      ReadRunChangesQuery,
      ListChangesDto<TeamRunDto> | null
    >(new ReadRunChangesQuery(teamId, user.id, since ?? null));

    if (!changes) {
      throw new NotFoundException();
    }

    return listChangesOf(changes, (each) =>
      TaskRunHttpMapper.teamToResponse(each),
    );
  }

  @Get('runs/:runId')
  @ApiOperation({
    operationId: 'readTeamRun',
    summary: 'One run of the team',
  })
  @ApiParam({ name: 'runId', type: String })
  @ApiOkResponse({ type: TeamRunResponseDto })
  @ApiNotFoundResponse({ description: 'No such run for this caller' })
  async teamRun(
    @Param('teamId') teamId: string,
    @Param('runId') runId: string,
    @CurrentUser() user: AuthenticatedUser,
  ): Promise<TeamRunResponseDto> {
    const found = await this.queryBus.execute<
      ReadTeamRunQuery,
      TeamRunDto | null
    >(new ReadTeamRunQuery(teamId, runId, user.id));

    if (!found) {
      throw new NotFoundException();
    }

    return TaskRunHttpMapper.teamToResponse(found);
  }

  @Get('runs/:runId/config')
  @ApiOperation({
    operationId: 'readRunConfig',
    summary:
      'The station config a run ran with, and what changed since the station’s run before it',
  })
  @ApiParam({ name: 'runId', type: String })
  @ApiOkResponse({ type: RunConfigResponseDto })
  @ApiNotFoundResponse({ description: 'No such run for this caller' })
  async config(
    @Param('teamId') teamId: string,
    @Param('runId') runId: string,
    @CurrentUser() user: AuthenticatedUser,
  ): Promise<RunConfigResponseDto> {
    const found = await this.queryBus.execute<
      ReadRunConfigQuery,
      RunConfigDto | null
    >(new ReadRunConfigQuery(teamId, runId, user.id));

    if (!found) {
      throw new NotFoundException();
    }

    return new RunConfigResponseDto(found);
  }

  @Get('runs/:runId/notes')
  @ApiOperation({
    operationId: 'readRunNotes',
    summary: 'The task and the trail since it arrived at this run’s station',
  })
  @ApiParam({ name: 'runId', type: String })
  @ApiOkResponse({ type: RunNotesResponseDto })
  @ApiNotFoundResponse({ description: 'No such run for this caller' })
  async notes(
    @Param('runId') runId: string,
    @CurrentUser() user: AuthenticatedUser,
  ): Promise<RunNotesResponseDto> {
    const found = await this.queryBus.execute<
      ReadRunNotesQuery,
      RunNotesDto | null
    >(new ReadRunNotesQuery(runId, user.id));

    if (!found) {
      throw new NotFoundException();
    }

    return new RunNotesResponseDto(
      found.runId,
      found.taskId,
      found.title,
      found.description,
      found.attachments.map((each) => AttachmentHttpMapper.toResponse(each)),
      found.station
        ? new RunStationResponseDto(
            found.station.id,
            found.station.name,
            found.station.color,
            found.station.position,
            found.station.count,
          )
        : null,
      found.createdAt,
      found.briefing,
      found.progress,
      new LatestRunResponseDto(
        found.latestRun.id,
        found.latestRun.state,
        found.latestRun.progress,
        found.latestRun.waitingForYou,
        found.latestRun.yourMessage,
        found.latestRun.stoppableByYou,
      ),
      found.notes.map(NoteHttpMapper.toResponse),
      found.folded.map(NoteHttpMapper.foldedToResponse),
      found.spend && runSpendToResponse(found.spend),
    );
  }

  @Post('runs/:runId/messages')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({
    operationId: 'sendMessage',
    summary: 'Send a message to the agent of a run',
  })
  @ApiParam({ name: 'runId', type: String })
  @ApiNoContentResponse({
    description:
      'It joined the task’s trail, and starts the station again if the task was idle there',
  })
  @ApiNotFoundResponse({ description: 'No such run for this caller' })
  @ApiConflictResponse({
    description:
      'The task has moved on from that station, somebody wrote after the note that the sender saw last, a late message would stop the run, or the message answers a question that another person is the assignee of',
  })
  @ApiForbiddenResponse({
    description:
      'The caller is not a member of the team, nor a workspace admin, or the message answers a question that waits for the team and the caller is not a member of it, or the message would put the task on hold and the caller is not a member of the team',
  })
  async sendMessage(
    @Param('runId') runId: string,
    @CurrentUser() user: AuthenticatedUser,
    @Body() body: SendMessageRequestDto,
  ): Promise<void> {
    await this.commandBus.execute(
      new SendMessageCommand(
        runId,
        user.id,
        body.body ?? '',
        idsInput(body.attachments),
        idsInput(body.coAuthors),
        draftGenerationInput(body.draftGeneration),
        clientIdInput(body.id),
        afterInput(body.after),
      ),
    );
  }

  @Post('runs/:runId/stop')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({
    operationId: 'stopRun',
    summary: 'Stop the agent working a run',
  })
  @ApiParam({ name: 'runId', type: String })
  @ApiNoContentResponse({ description: 'The run received a stop request' })
  @ApiNotFoundResponse({ description: 'No such run for this caller' })
  @ApiConflictResponse({ description: 'The run is no longer in progress' })
  @ApiForbiddenResponse({
    description:
      'The caller is not a member of the team, nor a workspace admin',
  })
  async stop(
    @Param('runId') runId: string,
    @CurrentUser() user: AuthenticatedUser,
  ): Promise<void> {
    await this.commandBus.execute(new StopRunCommand(runId, user.id));
  }

  @Get('board/pull-requests')
  @ApiOperation({
    operationId: 'listBoardPullRequests',
    summary:
      'List the pull requests of every task not at a completed station, each with its task, state and summary',
  })
  @ApiOkResponse({ type: BoardPullRequestResponseDto, isArray: true })
  @ApiNotFoundResponse({ description: 'No such team for this caller' })
  async boardPullRequests(
    @Param('teamId') teamId: string,
    @CurrentUser() user: AuthenticatedUser,
  ): Promise<BoardPullRequestResponseDto[]> {
    const found = await this.queryBus.execute<
      ListBoardPullRequestsQuery,
      BoardPullRequestDto[] | null
    >(new ListBoardPullRequestsQuery(teamId, user.id));

    if (!found) {
      throw new NotFoundException();
    }

    return found.map((each) => new BoardPullRequestResponseDto(each));
  }

  @Get('tasks/:taskId/pull-requests')
  @ApiOperation({
    operationId: 'listTaskPullRequests',
    summary:
      'List the pull requests of a task, each with its state and summary',
  })
  @ApiParam({ name: 'taskId', type: String })
  @ApiOkResponse({ type: TaskPullRequestResponseDto, isArray: true })
  @ApiNotFoundResponse({ description: 'No such task for this caller' })
  async pullRequests(
    @Param('teamId') teamId: string,
    @Param('taskId') taskId: string,
    @CurrentUser() user: AuthenticatedUser,
  ): Promise<TaskPullRequestResponseDto[]> {
    const found = await this.queryBus.execute<
      ListTaskPullRequestsQuery,
      TaskPullRequestDto[] | null
    >(new ListTaskPullRequestsQuery(teamId, taskId, user.id));

    if (!found) {
      throw new NotFoundException();
    }

    return found.map((each) => new TaskPullRequestResponseDto(each));
  }

  @Get('tasks/:taskId/servers')
  @ApiOperation({
    operationId: 'listTaskServers',
    summary:
      'List the TCP ports that processes listen on in the task’s live sandbox',
  })
  @ApiParam({ name: 'taskId', type: String })
  @ApiOkResponse({ type: TaskServerResponseDto, isArray: true })
  @ApiNotFoundResponse({ description: 'No such task for this caller' })
  async servers(
    @Param('teamId') teamId: string,
    @Param('taskId') taskId: string,
    @CurrentUser() user: AuthenticatedUser,
  ): Promise<TaskServerResponseDto[]> {
    const found = await this.queryBus.execute<
      ListTaskServersQuery,
      TaskServerDto[] | null
    >(new ListTaskServersQuery(teamId, taskId, user.id));

    if (!found) {
      throw new NotFoundException();
    }

    return found.map((each) => new TaskServerResponseDto(each));
  }

  @Get('tasks/:taskId/runs')
  @ApiOperation({
    operationId: 'listTaskRuns',
    summary: 'List what has been run on a task, most recent first',
  })
  @ApiParam({ name: 'taskId' })
  @ApiOkResponse({ type: TaskRunResponseDto, isArray: true })
  async runs(
    @Param('taskId') taskId: string,
    @CurrentUser() user: AuthenticatedUser,
  ): Promise<TaskRunResponseDto[]> {
    const runs = await this.queryBus.execute<ListTaskRunsQuery, TaskRunDto[]>(
      new ListTaskRunsQuery(taskId, user.id),
    );

    return runs.map((each) => TaskRunHttpMapper.toResponse(each));
  }

  @Get('tasks/:taskId/notes')
  @ApiOperation({
    operationId: 'listTaskNotes',
    summary: 'The notes of a task from one position to another, oldest first',
  })
  @ApiParam({ name: 'taskId' })
  @ApiQuery({ name: 'from', type: Number })
  @ApiQuery({ name: 'to', type: Number })
  @ApiOkResponse({ type: NoteResponseDto, isArray: true })
  @ApiNotFoundResponse({ description: "No such task, or not the viewer's" })
  async taskNotes(
    @Param('taskId') taskId: string,
    @Query('from', ParseIntPipe) from: number,
    @Query('to', ParseIntPipe) to: number,
    @CurrentUser() user: AuthenticatedUser,
  ): Promise<NoteResponseDto[]> {
    const notes = await this.queryBus.execute<
      ReadTaskNotesQuery,
      NoteDto[] | null
    >(new ReadTaskNotesQuery(taskId, from, to, user.id));

    if (!notes) {
      throw new NotFoundException(`Task ${taskId} not found.`);
    }

    return notes.map(NoteHttpMapper.toResponse);
  }

  @Get('tasks/:taskId/moves')
  @ApiOperation({
    operationId: 'listTaskMoves',
    summary:
      'The moves on a task that no run made, by a person or by a line reaction, oldest first',
  })
  @ApiParam({ name: 'taskId' })
  @ApiOkResponse({ type: TaskMoveResponseDto, isArray: true })
  @ApiNotFoundResponse({ description: "No such task, or not the viewer's" })
  async taskMoves(
    @Param('taskId') taskId: string,
    @CurrentUser() user: AuthenticatedUser,
  ): Promise<TaskMoveResponseDto[]> {
    const moves = await this.queryBus.execute<
      ListTaskMovesQuery,
      TaskMoveDto[] | null
    >(new ListTaskMovesQuery(taskId, user.id));

    if (!moves) {
      throw new NotFoundException(`Task ${taskId} not found.`);
    }

    return moves.map((each) => new TaskMoveResponseDto(each));
  }

  @Get('tasks/:taskId/proposals')
  @ApiOperation({
    operationId: 'listTaskProposals',
    summary: 'The tasks the runs of a task proposed, oldest first',
    description:
      'A station run that may use propose-task proposes tasks for a person to create. Each proposal is numbered on its task from 1.',
  })
  @ApiParam({ name: 'taskId' })
  @ApiQuery({
    name: 'runId',
    type: String,
    required: false,
    description: 'Only the proposals of this run',
  })
  @ApiOkResponse({ type: TaskProposalResponseDto, isArray: true })
  @ApiNotFoundResponse({ description: "No such task, or not the viewer's" })
  async taskProposals(
    @Param('teamId') teamId: string,
    @Param('taskId') taskId: string,
    @Query('runId') runId: string | undefined,
    @CurrentUser() user: AuthenticatedUser,
  ): Promise<TaskProposalResponseDto[]> {
    const proposals = await this.queryBus.execute<
      ListTaskProposalsQuery,
      readonly TaskProposalDto[] | null
    >(new ListTaskProposalsQuery(teamId, taskId, runId ?? null, user.id));

    if (!proposals) {
      throw new NotFoundException(`Task ${taskId} not found.`);
    }

    return proposals.map((each) => TaskProposalHttpMapper.toResponse(each));
  }

  @Post('tasks/:taskId/proposals/:number/acceptance')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({
    operationId: 'acceptTaskProposal',
    summary: 'Accept a task a run proposed, so it is created',
  })
  @ApiParam({ name: 'taskId' })
  @ApiParam({ name: 'number', type: Number })
  @ApiNoContentResponse({ description: 'The task is being created' })
  @ApiNotFoundResponse({ description: 'No such task for this caller' })
  @ApiConflictResponse({
    description:
      'The proposal is already decided, or an earlier proposal it waits for is not a task yet',
  })
  @ApiForbiddenResponse({
    description:
      'The caller is not a member of the team, nor a workspace admin',
  })
  async acceptProposal(
    @Param('teamId') teamId: string,
    @Param('taskId') taskId: string,
    @Param('number', ParseIntPipe) number: number,
    @CurrentUser() user: AuthenticatedUser,
  ): Promise<void> {
    await this.commandBus.execute(
      new AcceptTaskProposalCommand(teamId, taskId, number, user.id),
    );
  }

  @ApiBody({ type: DismissProposalRequestDto, required: false })
  @Post('tasks/:taskId/proposals/:number/dismissal')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({
    operationId: 'dismissTaskProposal',
    summary: 'Turn down a task a run proposed',
  })
  @ApiParam({ name: 'taskId' })
  @ApiParam({ name: 'number', type: Number })
  @ApiNoContentResponse({ description: 'The proposal was dismissed' })
  @ApiNotFoundResponse({ description: 'No such task for this caller' })
  @ApiConflictResponse({ description: 'The proposal is already decided' })
  @ApiForbiddenResponse({
    description:
      'The caller is not a member of the team, nor a workspace admin',
  })
  async dismissProposal(
    @Param('teamId') teamId: string,
    @Param('taskId') taskId: string,
    @Param('number', ParseIntPipe) number: number,
    @CurrentUser() user: AuthenticatedUser,
    @Body() body?: DismissProposalRequestDto,
  ): Promise<void> {
    await this.commandBus.execute(
      new DismissTaskProposalCommand(
        teamId,
        taskId,
        number,
        user.id,
        choiceInput(body?.because, 'because') ?? null,
      ),
    );
  }

  @Delete('tasks/:taskId/proposals/:number/dismissal')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({
    operationId: 'restoreTaskProposal',
    summary: 'Open again a task proposal that was dismissed or replaced',
  })
  @ApiParam({ name: 'taskId' })
  @ApiParam({ name: 'number', type: Number })
  @ApiNoContentResponse({ description: 'The proposal is open again' })
  @ApiNotFoundResponse({ description: 'No such task for this caller' })
  @ApiConflictResponse({
    description: 'The proposal is not dismissed or replaced',
  })
  @ApiForbiddenResponse({
    description:
      'The caller is not a member of the team, nor a workspace admin',
  })
  async restoreProposal(
    @Param('teamId') teamId: string,
    @Param('taskId') taskId: string,
    @Param('number', ParseIntPipe) number: number,
    @CurrentUser() user: AuthenticatedUser,
  ): Promise<void> {
    await this.commandBus.execute(
      new RestoreTaskProposalCommand(teamId, taskId, number, user.id),
    );
  }

  @Get('tasks/:taskId/trace')
  @ApiOperation({
    operationId: 'readTaskTrace',
    summary: 'Every run of a task, as one trace',
  })
  @ApiParam({ name: 'taskId' })
  @ApiOkResponse({ type: TaskTraceResponseDto })
  @ApiNotFoundResponse({ description: "No such task, or not the viewer's" })
  async trace(
    @Param('taskId') taskId: string,
    @CurrentUser() user: AuthenticatedUser,
  ): Promise<TaskTraceResponseDto> {
    const trace = await this.queryBus.execute<
      ReadTaskTraceQuery,
      TaskTraceDto | null
    >(new ReadTaskTraceQuery(taskId, user.id));

    if (!trace) {
      throw new NotFoundException(`Task ${taskId} not found.`);
    }

    return TaskTraceHttpMapper.toResponse(trace);
  }

  @Delete('tasks/:taskId')
  @ApiOperation({
    operationId: 'deleteTask',
    summary: 'Delete a task',
  })
  @ApiParam({
    name: 'taskId',
    example: 'a17c4e02-9b3d-4f61-8e5a-0c2d7b9f4a13',
  })
  @ApiQuery({
    name: 'onlyWithoutAgent',
    required: false,
    type: Boolean,
    description:
      'True to refuse the request with 422 when it would stop an agent or start one. Use it for a request that waited for a connection',
  })
  @ApiNoContentResponse({ description: 'The task is gone' })
  @ApiNotFoundResponse({ description: 'No such task for this caller' })
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiForbiddenResponse({
    description:
      'The caller is not a member of the team, nor a workspace admin',
  })
  async remove(
    @Param('teamId') teamId: string,
    @Param('taskId') taskId: string,
    @Query('onlyWithoutAgent') onlyWithoutAgent: string | undefined,
    @CurrentUser() user: AuthenticatedUser,
  ): Promise<void> {
    await this.commandBus.execute<DeleteTaskCommand, void>(
      new DeleteTaskCommand(
        teamId,
        taskId,
        user.id,
        onlyWithoutAgent === 'true',
      ),
    );
  }

  @Post('lines/:lineId/stations/:stationId/tasks')
  @ApiOperation({
    operationId: 'addTask',
    summary: 'Add a task to a station',
  })
  @ApiParam({ name: 'lineId', example: '7b2c9e14-3a5d-4c8f-b6e1-9d0a2f7c5b43' })
  @ApiParam({
    name: 'stationId',
    example: 'd41f0a2c-8b7e-4f19-9d3a-6c5e2b1a4f80',
  })
  @ApiCreatedResponse({ type: TaskResponseDto })
  @ApiNotFoundResponse({ description: 'No such station for this caller' })
  @ApiUnprocessableEntityResponse({
    description: 'Invalid title or description',
  })
  @ApiConflictResponse({ description: 'A task with this id was added already' })
  @ApiForbiddenResponse({
    description:
      'The caller is not a member of the team, nor a workspace admin',
  })
  async add(
    @Param('teamId') teamId: string,
    @Param('lineId') lineId: string,
    @Param('stationId') stationId: string,
    @Body() body: AddTaskRequestDto,
    @CurrentUser() user: AuthenticatedUser,
  ): Promise<TaskResponseDto> {
    const added = await this.commandBus.execute<AddTaskCommand, string>(
      new AddTaskCommand(
        teamId,
        lineId,
        stationId,
        body.title,
        body.description ?? null,
        user.id,
        idsInput(body.attachments),
        body.base ?? null,
        body.blockedBy === undefined
          ? []
          : requiredIdsInput(body.blockedBy, 'blockedBy'),
        clientIdInput(body.id),
        body.onlyWithoutAgent === true,
      ),
    );

    return this.readBack(teamId, added, user);
  }

  @Post('lines/:lineId/tasks/:taskId/move')
  @ApiOperation({
    operationId: 'moveTask',
    summary: 'Move a task to another station on the same line',
  })
  @ApiParam({ name: 'lineId', example: '7b2c9e14-3a5d-4c8f-b6e1-9d0a2f7c5b43' })
  @ApiParam({
    name: 'taskId',
    example: 'a17c4e02-9b3d-4f61-8e5a-0c2d7b9f4a13',
  })
  @ApiOkResponse({ type: TaskResponseDto })
  @ApiNotFoundResponse({
    description: 'No such task or station for this caller',
  })
  @ApiUnprocessableEntityResponse({
    description:
      'A person may only start a task from the backlog, park it back there, close it, send a finished task back to an earlier station, or move a maintenance task to any work station',
  })
  @HttpCode(HttpStatus.OK)
  @ApiForbiddenResponse({
    description:
      'The caller is not a member of the team, nor a workspace admin',
  })
  async move(
    @Param('teamId') teamId: string,
    @Param('lineId') lineId: string,
    @Param('taskId') taskId: string,
    @Body() body: MoveTaskRequestDto,
    @CurrentUser() user: AuthenticatedUser,
  ): Promise<TaskResponseDto> {
    await this.commandBus.execute<MoveTaskCommand, void>(
      new MoveTaskCommand(
        teamId,
        lineId,
        taskId,
        body.stationId,
        body.revision,
        body.afterTaskId ?? null,
        user.id,
        body.reason ?? null,
        body.onlyWithoutAgent === true,
      ),
    );

    return this.readBack(teamId, taskId, user);
  }

  @Put('tasks/:taskId/assignee')
  @ApiOperation({
    operationId: 'assignTask',
    summary: 'Assign a task to a team member, or clear its assignee',
  })
  @ApiConflictResponse({
    description: 'The task has another assignee than the expected one',
  })
  @ApiParam({
    name: 'taskId',
    example: 'a17c4e02-9b3d-4f61-8e5a-0c2d7b9f4a13',
  })
  @ApiUnprocessableEntityResponse({
    description:
      'The assignee is not on the team, or no longer has access to the workspace',
  })
  @ApiOkResponse({ type: TaskResponseDto })
  @ApiNotFoundResponse({ description: 'No such task for this caller' })
  @HttpCode(HttpStatus.OK)
  @ApiForbiddenResponse({
    description:
      'The caller is not a member of the team, nor a workspace admin',
  })
  async assign(
    @Param('teamId') teamId: string,
    @Param('taskId') taskId: string,
    @Body() body: AssignTaskRequestDto,
    @CurrentUser() user: AuthenticatedUser,
  ): Promise<TaskResponseDto> {
    await this.commandBus.execute<AssignTaskCommand, void>(
      new AssignTaskCommand(
        teamId,
        taskId,
        body.assigneeId ?? null,
        user.id,
        body.expectedAssigneeId,
      ),
    );

    return this.readBack(teamId, taskId, user);
  }

  @Put('tasks/:taskId/blocked-by')
  @ApiOperation({
    operationId: 'blockTask',
    summary: 'Set the tasks a task waits for, or clear them',
    description:
      'Only a task in Backlog can wait for other tasks. While it waits, it stays in Backlog or is completed. When the last task it waits for is completed, Spotlight moves it to the first station of its line, where its run starts. A task cannot wait for a task that waits for it.',
  })
  @ApiParam({
    name: 'taskId',
    example: 'a17c4e02-9b3d-4f61-8e5a-0c2d7b9f4a13',
  })
  @ApiOkResponse({ type: TaskResponseDto })
  @ApiNotFoundResponse({
    description:
      'No such task for this caller, or a blocking task on a team the caller does not see',
  })
  @ApiBadRequestResponse({ description: 'blockedBy is not a list of ids' })
  @ApiUnprocessableEntityResponse({
    description: 'The task would wait for itself',
  })
  @ApiConflictResponse({
    description:
      'The task has left Backlog, a blocking task already waits for it, or the blocking tasks are not the expected ones',
  })
  @HttpCode(HttpStatus.OK)
  @ApiForbiddenResponse({
    description:
      'The caller is not a member of the team, nor a workspace admin',
  })
  async block(
    @Param('teamId') teamId: string,
    @Param('taskId') taskId: string,
    @Body() body: BlockTaskRequestDto,
    @CurrentUser() user: AuthenticatedUser,
  ): Promise<TaskResponseDto> {
    await this.commandBus.execute<BlockTaskCommand, void>(
      new BlockTaskCommand(
        teamId,
        taskId,
        requiredIdsInput(body.blockedBy, 'blockedBy'),
        user.id,
        body.expectedBlockedBy === undefined
          ? undefined
          : requiredIdsInput(body.expectedBlockedBy, 'expectedBlockedBy'),
      ),
    );

    return this.readBack(teamId, taskId, user);
  }

  @Post('tasks/:taskId/resume')
  @ApiOperation({
    operationId: 'resumeLine',
    summary: 'Resume the line on a task that is on hold',
    description:
      'Sending a message to a station run that is not an answer puts the task on hold. While it is on hold, every member of the team can send the agent turns. The line waits until a member resumes it here, until a member moves the task, or until the agent resumes it because a member asked it to. A task that an agent chat holds resumes only for the person whose chat it is.',
  })
  @ApiParam({
    name: 'taskId',
    example: 'a17c4e02-9b3d-4f61-8e5a-0c2d7b9f4a13',
  })
  @ApiOkResponse({ type: TaskResponseDto })
  @ApiNotFoundResponse({ description: 'No such task for this caller' })
  @ApiConflictResponse({
    description:
      'The task is not on hold, an agent chat of another person holds it, or it cannot move on to that station',
  })
  @HttpCode(HttpStatus.OK)
  @ApiForbiddenResponse({
    description:
      'The caller is not a member of the team, nor a workspace admin',
  })
  async resumeLine(
    @Param('teamId') teamId: string,
    @Param('taskId') taskId: string,
    @Body() body: ResumeLineRequestDto,
    @CurrentUser() user: AuthenticatedUser,
  ): Promise<TaskResponseDto> {
    await this.commandBus.execute<ResumeLineCommand, void>(
      new ResumeLineCommand(
        teamId,
        taskId,
        user.id,
        body.next,
        body.stationId ?? null,
        body.verdict ?? null,
        body.summary ?? null,
      ),
    );

    return this.readBack(teamId, taskId, user);
  }

  @Post('tasks/:taskId/messages')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    operationId: 'sendTaskMessage',
    summary: 'Send a message to a task at the station it stands at',
    description:
      'For a task with no run at its station, for example because its agent could not start, or whose run waits on a person’s answer. The message joins the trail at the task’s station. It answers or drives as a message to a run there does, so a run waiting on an answer takes it up, but it never puts the task on hold, and Spotlight tries to start the station’s agent again. When it still cannot, the message stays and runNotStarted says why.',
  })
  @ApiParam({
    name: 'taskId',
    example: 'a17c4e02-9b3d-4f61-8e5a-0c2d7b9f4a13',
  })
  @ApiOkResponse({ type: TaskResponseDto })
  @ApiNotFoundResponse({ description: 'No such task for this caller' })
  @ApiConflictResponse({
    description:
      'Somebody wrote after the note that the sender saw last, the task is at another station than the sender saw, the message answers a question that another person is the assignee of, or the task’s run waits on a decision, such as an approval, that a message cannot give (type urn:spotlight:problem:run-awaits-decision)',
  })
  @ApiForbiddenResponse({
    description:
      'The caller is not a member of the team, nor a workspace admin, or the message answers a question that waits for the team and the caller is not a member of it',
  })
  async sendTaskMessage(
    @Param('teamId') teamId: string,
    @Param('taskId') taskId: string,
    @Body() body: SendTaskMessageRequestDto,
    @CurrentUser() user: AuthenticatedUser,
  ): Promise<TaskResponseDto> {
    const sent = await this.commandBus.execute<
      SendTaskMessageCommand,
      TaskMessageSent
    >(
      new SendTaskMessageCommand(
        teamId,
        taskId,
        user.id,
        body.body ?? '',
        idsInput(body.attachments),
        idsInput(body.coAuthors),
        draftGenerationInput(body.draftGeneration),
        clientIdInput(body.id),
        afterInput(body.after),
        body.stationId ?? null,
        body.corrects ?? false,
      ),
    );

    if (sent.kind === 'awaits-decision') {
      throw ProblemException.of({
        slug: 'run-awaits-decision',
        title: 'The task’s run waits on a decision',
        status: HttpStatus.CONFLICT,
        detail: `Run ${sent.runId} waits for a person to decide on an approval, which a message cannot answer. Decide it from its inbox item. Nothing was sent.`,
      });
    }

    return this.readBack(teamId, taskId, user);
  }

  @Post('tasks/:taskId/start')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    operationId: 'startTaskRun',
    summary: 'Try again to start the run of a task whose agent did not start',
    description:
      'Spotlight tries to start the agent of the task’s station again. When it still cannot, runNotStarted says why.',
  })
  @ApiParam({
    name: 'taskId',
    example: 'a17c4e02-9b3d-4f61-8e5a-0c2d7b9f4a13',
  })
  @ApiOkResponse({ type: TaskResponseDto })
  @ApiNotFoundResponse({ description: 'No such task for this caller' })
  @ApiConflictResponse({
    description: 'The task is not waiting for its run to start',
  })
  @ApiForbiddenResponse({
    description:
      'The caller is not a member of the team, nor a workspace admin',
  })
  async startTaskRun(
    @Param('teamId') teamId: string,
    @Param('taskId') taskId: string,
    @CurrentUser() user: AuthenticatedUser,
  ): Promise<TaskResponseDto> {
    await this.commandBus.execute<StartTaskRunCommand, void>(
      new StartTaskRunCommand(teamId, taskId, user.id),
    );

    return this.readBack(teamId, taskId, user);
  }

  @Post('tasks/:taskId/start-over')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    operationId: 'startTaskOver',
    summary: 'Start the task’s run over on the line’s current configuration',
    description:
      'Spotlight stops the task’s current run, or lets go of the run it waits on, closes its open question, and starts a fresh run at the same station. The fresh run gets a new sandbox with the line’s configuration as it is now (image, setup, the station’s prompt) and does not continue the earlier run’s conversation. Its working copy is as the earlier run last saved it. Anything else left in the old sandbox, such as installed tools or running processes, is lost.',
  })
  @ApiParam({
    name: 'taskId',
    example: 'a17c4e02-9b3d-4f61-8e5a-0c2d7b9f4a13',
  })
  @ApiOkResponse({ type: TaskResponseDto })
  @ApiNotFoundResponse({ description: 'No such task for this caller' })
  @ApiConflictResponse({
    description:
      'The task has no run to start over: it is finished, blocked, on hold, or at a station where no agent runs',
  })
  @ApiForbiddenResponse({
    description:
      'The caller is not a member of the team, nor a workspace admin',
  })
  async startTaskOver(
    @Param('teamId') teamId: string,
    @Param('taskId') taskId: string,
    @CurrentUser() user: AuthenticatedUser,
  ): Promise<TaskResponseDto> {
    await this.commandBus.execute<StartTaskOverCommand, void>(
      new StartTaskOverCommand(teamId, taskId, user.id),
    );

    return this.readBack(teamId, taskId, user);
  }
}
