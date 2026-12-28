import { AcceptInviteCommand } from '@identity/application/commands/accept-invite.command';
import { ResendInviteCommand } from '@identity/application/commands/resend-invite.command';
import { RevokeInviteCommand } from '@identity/application/commands/revoke-invite.command';
import type {
  InvitePreviewDto,
  JoinedWorkspaceDto,
  WorkspaceInviteDto,
} from '@identity/application/dto/invite.dto';
import { ListWorkspaceInvitesQuery } from '@identity/application/queries/list-workspace-invites.query';
import { ReadInviteQuery } from '@identity/application/queries/read-invite.query';
import { WorkspaceInviting } from '@identity/application/services/workspace-inviting.service';
import { InviteToWorkspaceRequestDto } from '@identity/presentation/http/dto/invite.request.dto';
import {
  InviteOutcomesResponseDto,
  InvitePreviewResponseDto,
  JoinedWorkspaceResponseDto,
  WorkspaceInviteResponseDto,
} from '@identity/presentation/http/dto/invite.response.dto';
import {
  Body,
  Controller,
  Delete,
  Get,
  Header,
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
  ApiNoContentResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiTags,
  ApiUnauthorizedResponse,
  ApiUnprocessableEntityResponse,
} from '@nestjs/swagger';
import type { AuthenticatedUser } from '@platform/http/authenticated-user';
import { AllowAnonymous } from '@platform/http/decorators/allow-anonymous.decorator';
import {
  CurrentUser,
  OptionalUser,
} from '@platform/http/decorators/current-user.decorator';
import { InAudience } from '@platform/http/decorators/in-audience.decorator';
import { RateLimited } from '@platform/http/decorators/rate-limited.decorator';

const textOf = (raw: unknown): string =>
  typeof raw === 'string' || typeof raw === 'number' || typeof raw === 'boolean'
    ? String(raw)
    : '';

const listed = (raw: unknown): string[] =>
  Array.isArray(raw) ? raw.map(String) : [];

@ApiTags('invites')
@ApiUnauthorizedResponse({ description: 'No valid session' })
@Controller('workspaces/:slug/invites')
export class WorkspaceInviteController {
  constructor(
    private readonly commandBus: CommandBus,
    private readonly queryBus: QueryBus,
    private readonly inviting: WorkspaceInviting,
  ) {}

  @Get()
  @ApiOperation({
    operationId: 'listWorkspaceInvites',
    summary: 'List the invitations this workspace is still waiting on',
  })
  @ApiParam({ name: 'slug', example: 'acme' })
  @ApiOkResponse({ type: WorkspaceInviteResponseDto, isArray: true })
  @ApiNotFoundResponse({
    description: 'No such workspace, or not yours to invite to',
  })
  async list(
    @Param('slug') slug: string,
    @CurrentUser() user: AuthenticatedUser,
  ): Promise<WorkspaceInviteResponseDto[]> {
    const found = await this.queryBus.execute<
      ListWorkspaceInvitesQuery,
      WorkspaceInviteDto[] | null
    >(new ListWorkspaceInvitesQuery(slug, user.id));

    if (!found) {
      throw new NotFoundException();
    }

    return found;
  }

  @Post()
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    operationId: 'inviteToWorkspace',
    summary: 'Invite people to this workspace by email, with a role and teams',
    description:
      'One invitation per address. Spotlight resends a pending or run-out invitation with a fresh link. Spotlight reports an address that is already in the workspace and sends it nothing.',
  })
  @ApiParam({ name: 'slug', example: 'acme' })
  @ApiOkResponse({ type: InviteOutcomesResponseDto })
  @ApiForbiddenResponse({ description: 'You cannot assign this role' })
  @ApiConflictResponse({ description: 'Another invitation was just sent' })
  @ApiNotFoundResponse({
    description: 'No such workspace, or not yours to invite to',
  })
  @ApiUnprocessableEntityResponse({
    description: 'An address, role or team that is not valid',
  })
  async invite(
    @Param('slug') slug: string,
    @Body() body: InviteToWorkspaceRequestDto,
    @CurrentUser() user: AuthenticatedUser,
  ): Promise<InviteOutcomesResponseDto> {
    const outcomes = await this.inviting.invite({
      slug,
      emails: listed(body.emails),
      role: textOf(body.role),
      teamIds: listed(body.teamIds),
      viewerId: user.id,
    });

    if (!outcomes) {
      throw new NotFoundException();
    }

    return { outcomes };
  }

  @Post(':inviteId/resend')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    operationId: 'resendInvite',
    summary: 'Resend an invitation, with a fresh link and two more weeks',
  })
  @ApiParam({ name: 'slug', example: 'acme' })
  @ApiParam({ name: 'inviteId' })
  @ApiOkResponse({ type: WorkspaceInviteResponseDto })
  @ApiConflictResponse({ description: 'Already accepted or revoked' })
  @ApiNotFoundResponse({ description: 'No such invitation for this caller' })
  async resend(
    @Param('slug') slug: string,
    @Param('inviteId') inviteId: string,
    @CurrentUser() user: AuthenticatedUser,
  ): Promise<WorkspaceInviteResponseDto> {
    const sent = await this.commandBus.execute<
      ResendInviteCommand,
      WorkspaceInviteDto | null
    >(new ResendInviteCommand(slug, inviteId, user.id));

    if (!sent) {
      throw new NotFoundException();
    }

    return sent;
  }

  @Delete(':inviteId')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({
    operationId: 'revokeInvite',
    summary: 'Revoke an invitation',
    description: 'The link of the invitation stops working.',
  })
  @ApiParam({ name: 'slug', example: 'acme' })
  @ApiParam({ name: 'inviteId' })
  @ApiNoContentResponse({ description: 'The link no longer works' })
  @ApiConflictResponse({ description: 'Already accepted' })
  @ApiNotFoundResponse({ description: 'No such invitation for this caller' })
  async revoke(
    @Param('slug') slug: string,
    @Param('inviteId') inviteId: string,
    @CurrentUser() user: AuthenticatedUser,
  ): Promise<void> {
    const revoked = await this.commandBus.execute<RevokeInviteCommand, boolean>(
      new RevokeInviteCommand(slug, inviteId, user.id),
    );

    if (!revoked) {
      throw new NotFoundException();
    }
  }
}

@ApiTags('invites')
@InAudience('web')
@Controller('invites')
export class InviteController {
  constructor(
    private readonly commandBus: CommandBus,
    private readonly queryBus: QueryBus,
  ) {}

  @Get(':token')
  @AllowAnonymous({ readsSession: true })
  // The answer depends on who is signed in.
  @Header('Cache-Control', 'private, no-store')
  @RateLimited({ name: 'invite-preview', max: 30, windowSeconds: 60 })
  @ApiOperation({
    operationId: 'readInvite',
    summary: 'Read the preview of an invitation',
  })
  @ApiParam({ name: 'token' })
  @ApiOkResponse({ type: InvitePreviewResponseDto })
  @ApiNotFoundResponse({ description: 'No invitation by that link' })
  async read(
    @Param('token') token: string,
    @OptionalUser() viewer: AuthenticatedUser | null,
  ): Promise<InvitePreviewResponseDto> {
    const preview = await this.queryBus.execute<
      ReadInviteQuery,
      InvitePreviewDto | null
    >(new ReadInviteQuery(token, viewer?.email ?? null));

    if (!preview) {
      throw new NotFoundException();
    }

    return preview;
  }

  @Post(':token/accept')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    operationId: 'acceptInvite',
    summary:
      'Take up an invitation, joining the workspace and the teams it was sent for',
  })
  @ApiParam({ name: 'token' })
  @ApiOkResponse({ type: JoinedWorkspaceResponseDto })
  @ApiUnauthorizedResponse({ description: 'No valid session' })
  @ApiForbiddenResponse({ description: 'Signed in as somebody else' })
  @ApiConflictResponse({ description: 'Already accepted, revoked or run out' })
  @ApiNotFoundResponse({ description: 'No invitation by that link' })
  async accept(
    @Param('token') token: string,
    @CurrentUser() user: AuthenticatedUser,
  ): Promise<JoinedWorkspaceResponseDto> {
    const joined = await this.commandBus.execute<
      AcceptInviteCommand,
      JoinedWorkspaceDto | null
    >(new AcceptInviteCommand(token, user.id, user.email));

    if (!joined) {
      throw new NotFoundException();
    }

    return joined;
  }
}
