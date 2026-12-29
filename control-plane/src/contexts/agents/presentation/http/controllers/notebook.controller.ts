import { RestoreNotebookCommand } from '@agents/application/commands/restore-notebook.command';
import { ReviseNotebookCommand } from '@agents/application/commands/revise-notebook.command';
import type {
  NotebookDto,
  NotebookRevisionDto,
} from '@agents/application/dto/notebook.dto';
import { ListNotebookRevisionsQuery } from '@agents/application/queries/list-notebook-revisions.query';
import { ReadNotebookRevisionQuery } from '@agents/application/queries/read-notebook-revision.query';
import { ReadNotebookQuery } from '@agents/application/queries/read-notebook.query';
import {
  RestoreNotebookRequestDto,
  ReviseNotebookRequestDto,
} from '@agents/presentation/http/dto/notebook.request.dto';
import {
  NotebookResponseDto,
  NotebookRevisionResponseDto,
} from '@agents/presentation/http/dto/notebook.response.dto';
import {
  restoredNotebookInput,
  revisedNotebookInput,
} from '@agents/presentation/http/mappers/notebook-input';
import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  NotFoundException,
  Param,
  ParseIntPipe,
  Post,
  Put,
} from '@nestjs/common';
import { CommandBus, QueryBus } from '@nestjs/cqrs';
import {
  ApiBadRequestResponse,
  ApiBody,
  ApiConflictResponse,
  ApiForbiddenResponse,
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

const NEWER = ApiConflictResponse({
  description: 'There is a newer revision than the one the caller read',
});

const REVISION = ApiParam({ name: 'revision', type: Number, example: 3 });

@ApiTags('agents')
@ApiUnauthorizedResponse({ description: 'No valid session' })
@ApiForbiddenResponse({ description: 'The caller is not a member of the team' })
@ApiNotFoundResponse({
  description: 'No such agent or revision for this caller',
})
@ApiParam({ name: 'agentId', example: '3f8a1c6e-5d27-4b9a-8e40-7c1d2f6b9a35' })
@Controller('agents/:agentId/notebook')
export class NotebookController {
  constructor(
    private readonly commandBus: CommandBus,
    private readonly queryBus: QueryBus,
  ) {}

  @Get()
  @ApiOperation({
    operationId: 'readNotebook',
    summary: 'Read what an agent wrote down for itself',
  })
  @ApiOkResponse({ type: NotebookResponseDto })
  async read(
    @Param('agentId') agentId: string,
    @CurrentUser() user: AuthenticatedUser,
  ): Promise<NotebookResponseDto> {
    const notebook = await this.queryBus.execute<
      ReadNotebookQuery,
      NotebookDto | null
    >(new ReadNotebookQuery(agentId, user.id));

    if (!notebook) {
      throw new NotFoundException();
    }

    return new NotebookResponseDto(notebook);
  }

  @Put()
  @ApiOperation({
    operationId: 'reviseNotebook',
    summary: 'Edit the notebook of an agent; every revision is kept',
  })
  @ApiBody({ type: ReviseNotebookRequestDto })
  @ApiOkResponse({ type: NotebookResponseDto })
  @ApiBadRequestResponse({ description: 'A field of the wrong type' })
  @NEWER
  @ApiUnprocessableEntityResponse({ description: 'More than 8,000 characters' })
  async revise(
    @Param('agentId') agentId: string,
    @Body() body: unknown,
    @CurrentUser() user: AuthenticatedUser,
  ): Promise<NotebookResponseDto> {
    const { base, body: written } = revisedNotebookInput(body);

    return this.written(
      agentId,
      new ReviseNotebookCommand(agentId, user.id, base, written),
      user,
    );
  }

  @Get('revisions')
  @ApiOperation({
    operationId: 'listNotebookRevisions',
    summary: 'List the newest 100 revisions of a notebook, newest first',
  })
  @ApiOkResponse({ type: NotebookRevisionResponseDto, isArray: true })
  async revisions(
    @Param('agentId') agentId: string,
    @CurrentUser() user: AuthenticatedUser,
  ): Promise<NotebookRevisionResponseDto[]> {
    const listed = await this.queryBus.execute<
      ListNotebookRevisionsQuery,
      readonly NotebookRevisionDto[] | null
    >(new ListNotebookRevisionsQuery(agentId, user.id));

    if (!listed) {
      throw new NotFoundException();
    }

    return listed.map((each) => new NotebookRevisionResponseDto(each));
  }

  @Get('revisions/:revision')
  @ApiOperation({
    operationId: 'readNotebookRevision',
    summary: 'Read an earlier revision of a notebook',
  })
  @REVISION
  @ApiOkResponse({ type: NotebookResponseDto })
  async revision(
    @Param('agentId') agentId: string,
    @Param('revision', ParseIntPipe) revision: number,
    @CurrentUser() user: AuthenticatedUser,
  ): Promise<NotebookResponseDto> {
    const notebook = await this.queryBus.execute<
      ReadNotebookRevisionQuery,
      NotebookDto | null
    >(new ReadNotebookRevisionQuery(agentId, revision, user.id));

    if (!notebook) {
      throw new NotFoundException();
    }

    return new NotebookResponseDto(notebook);
  }

  @Post('revisions/:revision/restore')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    operationId: 'restoreNotebook',
    summary: 'Write an earlier revision again as the newest one',
  })
  @REVISION
  @ApiBody({ type: RestoreNotebookRequestDto })
  @ApiOkResponse({ type: NotebookResponseDto })
  @ApiBadRequestResponse({ description: 'A field of the wrong type' })
  @NEWER
  async restore(
    @Param('agentId') agentId: string,
    @Param('revision', ParseIntPipe) revision: number,
    @Body() body: unknown,
    @CurrentUser() user: AuthenticatedUser,
  ): Promise<NotebookResponseDto> {
    const { base } = restoredNotebookInput(body);

    return this.written(
      agentId,
      new RestoreNotebookCommand(agentId, user.id, revision, base),
      user,
    );
  }

  private async written(
    agentId: string,
    command: ReviseNotebookCommand | RestoreNotebookCommand,
    user: AuthenticatedUser,
  ): Promise<NotebookResponseDto> {
    const revision = await this.commandBus.execute<
      typeof command,
      number | null
    >(command);

    if (revision === null) {
      throw new NotFoundException();
    }

    return this.read(agentId, user);
  }
}
