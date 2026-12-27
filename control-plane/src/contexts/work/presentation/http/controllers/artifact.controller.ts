import {
  BadRequestException,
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
  ApiNoContentResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiQuery,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import type { AuthenticatedUser } from '@platform/http/authenticated-user';
import { CurrentUser } from '@platform/http/decorators/current-user.decorator';
import { nonEmpty } from '@shared-kernel/domain/non-empty';
import {
  DeleteArtifactCommand,
  ShareArtifactCommand,
} from '@work/application/commands/artifact.commands';
import type {
  ArtifactContentLinksDto,
  ArtifactDto,
} from '@work/application/dto/artifact.dto';
import {
  type ArtifactsOf,
  LinkArtifactContentQuery,
  ListArtifactsQuery,
  ReadArtifactQuery,
} from '@work/application/queries/artifact.queries';
import {
  ArtifactContentLinksResponseDto,
  ArtifactResponseDto,
} from '@work/presentation/http/dto/artifact.response.dto';

const wantedOf = (
  agentId: string | undefined,
  chatId: string | undefined,
): ArtifactsOf => {
  if (nonEmpty(agentId) && !nonEmpty(chatId)) {
    return { kind: 'agent', agentId };
  }

  if (nonEmpty(chatId) && !nonEmpty(agentId)) {
    return { kind: 'chat', chatId };
  }

  throw new BadRequestException('Name an agent or a chat.');
};

@ApiTags('artifacts')
@ApiUnauthorizedResponse({ description: 'No valid session' })
@ApiParam({ name: 'teamId', type: String })
@Controller('teams/:teamId/artifacts')
export class ArtifactController {
  constructor(
    private readonly queryBus: QueryBus,
    private readonly commandBus: CommandBus,
  ) {}

  @Get()
  @ApiOperation({
    operationId: 'listArtifacts',
    summary:
      'The artifacts of an agent or a chat that the caller can open, latest first',
  })
  @ApiQuery({ name: 'agent', required: false, type: String })
  @ApiQuery({ name: 'chat', required: false, type: String })
  @ApiOkResponse({ type: [ArtifactResponseDto] })
  @ApiBadRequestResponse({ description: 'Not one agent or one chat' })
  async list(
    @Param('teamId') teamId: string,
    @Query('agent') agentId: string | undefined,
    @Query('chat') chatId: string | undefined,
    @CurrentUser() user: AuthenticatedUser,
  ): Promise<ArtifactResponseDto[]> {
    const found = await this.queryBus.execute<
      ListArtifactsQuery,
      ArtifactDto[]
    >(new ListArtifactsQuery(teamId, user.id, wantedOf(agentId, chatId)));

    return found.map((each) => new ArtifactResponseDto(each));
  }

  @Get(':artifactId')
  @ApiOperation({
    operationId: 'readArtifact',
    summary: 'One artifact with all its versions',
  })
  @ApiOkResponse({ type: ArtifactResponseDto })
  @ApiNotFoundResponse({ description: 'No such artifact for this caller' })
  async read(
    @Param('teamId') teamId: string,
    @Param('artifactId') artifactId: string,
    @CurrentUser() user: AuthenticatedUser,
  ): Promise<ArtifactResponseDto> {
    const found = await this.queryBus.execute<
      ReadArtifactQuery,
      ArtifactDto | null
    >(new ReadArtifactQuery(teamId, artifactId, user.id));

    if (!found) {
      throw new NotFoundException();
    }

    return new ArtifactResponseDto(found);
  }

  @Get(':artifactId/versions/:version/content')
  @ApiOperation({
    operationId: 'linkArtifactContent',
    summary: 'Short-lived addresses of the content of one version',
  })
  @ApiParam({ name: 'version', type: Number })
  @ApiOkResponse({ type: ArtifactContentLinksResponseDto })
  @ApiNotFoundResponse({ description: 'No such version for this caller' })
  async content(
    @Param('teamId') teamId: string,
    @Param('artifactId') artifactId: string,
    @Param('version', ParseIntPipe) version: number,
    @CurrentUser() user: AuthenticatedUser,
  ): Promise<ArtifactContentLinksResponseDto> {
    const links = await this.queryBus.execute<
      LinkArtifactContentQuery,
      ArtifactContentLinksDto | null
    >(new LinkArtifactContentQuery(teamId, artifactId, version, user.id));

    if (!links) {
      throw new NotFoundException();
    }

    return new ArtifactContentLinksResponseDto(links);
  }

  @Post(':artifactId/share')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({
    operationId: 'shareArtifact',
    summary: 'Share a private artifact and its later versions with the team',
    description: 'Final: a shared artifact cannot be made private again.',
  })
  @ApiNoContentResponse({ description: 'The team can open it' })
  @ApiNotFoundResponse({ description: 'No such artifact for this caller' })
  async share(
    @Param('teamId') teamId: string,
    @Param('artifactId') artifactId: string,
    @CurrentUser() user: AuthenticatedUser,
  ): Promise<void> {
    await this.commandBus.execute(
      new ShareArtifactCommand(teamId, artifactId, user.id),
    );
  }

  @Delete(':artifactId')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({
    operationId: 'deleteArtifact',
    summary: 'Delete an artifact and all its versions',
  })
  @ApiNoContentResponse({ description: 'It is gone' })
  @ApiNotFoundResponse({ description: 'No such artifact for this caller' })
  async delete(
    @Param('teamId') teamId: string,
    @Param('artifactId') artifactId: string,
    @CurrentUser() user: AuthenticatedUser,
  ): Promise<void> {
    await this.commandBus.execute(
      new DeleteArtifactCommand(teamId, artifactId, user.id),
    );
  }
}
