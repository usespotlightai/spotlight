import { EditMemoryCommand } from '@memory/application/commands/edit-memory.command';
import { RestoreTeamMemoryCommand } from '@memory/application/commands/restore-team-memory.command';
import { RetireMemoryCommand } from '@memory/application/commands/retire-memory.command';
import {
  type MemoryWriting,
  WriteMemoryCommand,
} from '@memory/application/commands/write-memory.command';
import {
  MEMORY_STATUS_NAMES,
  type TeamMemoryDetailDto,
  type TeamMemoryDto,
} from '@memory/application/dto/team-memory.dto';
import { ListTeamMemoriesQuery } from '@memory/application/queries/list-team-memories.query';
import { ReadTeamMemoryQuery } from '@memory/application/queries/read-team-memory.query';
import {
  RetireMemoryRequestDto,
  TeamMemoryDetailResponseDto,
  TeamMemoryResponseDto,
  WriteMemoryRequestDto,
} from '@memory/presentation/http/dto/team-memory.response.dto';
import {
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
  ApiBadRequestResponse,
  ApiBody,
  ApiConflictResponse,
  ApiCreatedResponse,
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
import { pageLimitOf } from '@platform/http/page-limit';
import { LONGEST_PAGE } from '@shared-kernel/application/dto/page.dto';

const text = (value: unknown): string =>
  typeof value === 'string' ? value : '';

const optional = (value: unknown): string | null =>
  typeof value === 'string' && value.trim() ? value : null;

const writingOf = (body: WriteMemoryRequestDto | undefined): MemoryWriting => ({
  kind: text(body?.kind),
  body: text(body?.body),
  lineId: optional(body?.lineId),
  stationId: optional(body?.stationId),
  repository: optional(body?.repository),
  paths: Array.isArray(body?.paths)
    ? body.paths.filter((each): each is string => typeof each === 'string')
    : [],
});

@ApiTags('memories')
@ApiUnauthorizedResponse({ description: 'No valid session' })
@ApiParam({ name: 'teamId', type: String })
@Controller('teams/:teamId/memories')
export class TeamMemoryController {
  constructor(
    private readonly queryBus: QueryBus,
    private readonly commandBus: CommandBus,
  ) {}

  @Get()
  @ApiOperation({
    operationId: 'listTeamMemories',
    summary:
      'What the team remembers, narrowed by where it applies and its kind',
  })
  @ApiQuery({ name: 'status', required: false, enum: MEMORY_STATUS_NAMES })
  @ApiQuery({ name: 'kind', required: false, type: String })
  @ApiQuery({ name: 'lineId', required: false, type: String })
  @ApiQuery({ name: 'stationId', required: false, type: String })
  @ApiQuery({ name: 'repository', required: false, type: String })
  @ApiQuery({
    name: 'path',
    required: false,
    type: String,
    description: 'Memories about paths beginning with this one',
  })
  @ApiQuery({
    name: 'search',
    required: false,
    type: String,
    description:
      'Only the memories whose text holds each word, in any case. At most 200 characters',
  })
  @ApiQuery({
    name: 'limit',
    required: false,
    type: Number,
    description: `At most this many, the latest first, up to ${LONGEST_PAGE}. All of them by default`,
  })
  @ApiBadRequestResponse({
    description: 'A limit that is not a whole number above 0',
  })
  @ApiOkResponse({ type: TeamMemoryResponseDto, isArray: true })
  @ApiNotFoundResponse({ description: 'No such team for this caller' })
  @ApiUnprocessableEntityResponse({
    description: 'A status or kind that no memory has',
  })
  async list(
    @Param('teamId') teamId: string,
    @Query() query: Record<string, unknown>,
    @CurrentUser() user: AuthenticatedUser,
  ): Promise<TeamMemoryResponseDto[]> {
    const listed = await this.queryBus.execute<
      ListTeamMemoriesQuery,
      TeamMemoryDto[]
    >(
      new ListTeamMemoriesQuery(teamId, user.id, {
        status: optional(query.status),
        kind: optional(query.kind),
        lineId: optional(query.lineId),
        stationId: optional(query.stationId),
        repository: optional(query.repository),
        path: optional(query.path),
        search: optional(query.search),
        limit:
          query.limit === undefined
            ? null
            : pageLimitOf(typeof query.limit === 'string' ? query.limit : ''),
      }),
    );

    return listed.map((each) => new TeamMemoryResponseDto(each));
  }

  @Post()
  @ApiOperation({
    operationId: 'writeMemory',
    summary: 'Tell the team something to remember. It is active at once',
  })
  @ApiBody({ type: WriteMemoryRequestDto })
  @ApiCreatedResponse({ type: TeamMemoryDetailResponseDto })
  @ApiNotFoundResponse({ description: 'No such team for this caller' })
  @ApiUnprocessableEntityResponse({
    description:
      'An unknown kind, a body too long, or a line, station or repository the team does not have',
  })
  async write(
    @Param('teamId') teamId: string,
    @Body() body: WriteMemoryRequestDto,
    @CurrentUser() user: AuthenticatedUser,
  ): Promise<TeamMemoryDetailResponseDto> {
    const memoryId = await this.commandBus.execute<WriteMemoryCommand, string>(
      new WriteMemoryCommand(teamId, user.id, writingOf(body)),
    );

    return this.detailOf(teamId, memoryId, user.id);
  }

  @Get(':memoryId')
  @ApiOperation({
    operationId: 'readTeamMemory',
    summary: 'One memory, and what it replaced or was replaced by',
  })
  @ApiParam({ name: 'memoryId', type: String })
  @ApiOkResponse({ type: TeamMemoryDetailResponseDto })
  @ApiNotFoundResponse({ description: 'No such memory for this caller' })
  async read(
    @Param('teamId') teamId: string,
    @Param('memoryId') memoryId: string,
    @CurrentUser() user: AuthenticatedUser,
  ): Promise<TeamMemoryDetailResponseDto> {
    return this.detailOf(teamId, memoryId, user.id);
  }

  @Post(':memoryId/edit')
  @ApiOperation({
    operationId: 'editMemory',
    summary:
      'Correct a memory: a new one replaces it, keeping what it cites, and it is retired',
  })
  @ApiParam({ name: 'memoryId', type: String })
  @ApiBody({ type: WriteMemoryRequestDto })
  @ApiCreatedResponse({ type: TeamMemoryDetailResponseDto })
  @ApiNotFoundResponse({ description: 'No such memory for this caller' })
  @ApiConflictResponse({ description: 'It was already retired' })
  @ApiUnprocessableEntityResponse({
    description:
      'An unknown kind, a body too long, or a line, station or repository the team does not have',
  })
  async edit(
    @Param('teamId') teamId: string,
    @Param('memoryId') memoryId: string,
    @Body() body: WriteMemoryRequestDto,
    @CurrentUser() user: AuthenticatedUser,
  ): Promise<TeamMemoryDetailResponseDto> {
    const successorId = await this.commandBus.execute<
      EditMemoryCommand,
      string
    >(new EditMemoryCommand(teamId, memoryId, user.id, writingOf(body)));

    return this.detailOf(teamId, successorId, user.id);
  }

  @Post(':memoryId/retire')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    operationId: 'retireMemory',
    summary: 'Stop briefing a memory to runs, saying why',
  })
  @ApiParam({ name: 'memoryId', type: String })
  @ApiBody({ type: RetireMemoryRequestDto })
  @ApiOkResponse({ type: TeamMemoryDetailResponseDto })
  @ApiNotFoundResponse({ description: 'No such memory for this caller' })
  @ApiConflictResponse({ description: 'It was already retired' })
  @ApiUnprocessableEntityResponse({
    description: 'The reason is missing or too long',
  })
  @ApiBody({ type: RetireMemoryRequestDto })
  async retire(
    @Param('teamId') teamId: string,
    @Param('memoryId') memoryId: string,
    @Body() body: RetireMemoryRequestDto | undefined,
    @CurrentUser() user: AuthenticatedUser,
  ): Promise<TeamMemoryDetailResponseDto> {
    await this.commandBus.execute<RetireMemoryCommand, void>(
      new RetireMemoryCommand(teamId, memoryId, user.id, text(body?.reason)),
    );

    return this.detailOf(teamId, memoryId, user.id);
  }

  @Post(':memoryId/restore')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    operationId: 'restoreTeamMemory',
    summary: 'Brief a retired memory to runs again',
  })
  @ApiParam({ name: 'memoryId', type: String })
  @ApiOkResponse({ type: TeamMemoryDetailResponseDto })
  @ApiNotFoundResponse({ description: 'No such memory for this caller' })
  @ApiConflictResponse({
    description: 'It is not retired, or a newer memory replaced it',
  })
  async restore(
    @Param('teamId') teamId: string,
    @Param('memoryId') memoryId: string,
    @CurrentUser() user: AuthenticatedUser,
  ): Promise<TeamMemoryDetailResponseDto> {
    await this.commandBus.execute<RestoreTeamMemoryCommand, void>(
      new RestoreTeamMemoryCommand(teamId, memoryId, user.id),
    );

    return this.detailOf(teamId, memoryId, user.id);
  }

  private async detailOf(
    teamId: string,
    memoryId: string,
    viewerId: string,
  ): Promise<TeamMemoryDetailResponseDto> {
    return new TeamMemoryDetailResponseDto(
      await this.queryBus.execute<ReadTeamMemoryQuery, TeamMemoryDetailDto>(
        new ReadTeamMemoryQuery(teamId, memoryId, viewerId),
      ),
    );
  }
}
