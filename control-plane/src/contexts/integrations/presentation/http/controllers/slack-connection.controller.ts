import { BeginSlackAppInstallCommand } from '@integrations/application/commands/begin-slack-app-install.command';
import { BeginSlackConnectionCommand } from '@integrations/application/commands/begin-slack-connection.command';
import { DisconnectSlackCommand } from '@integrations/application/commands/disconnect-slack.command';
import { FinishSlackSignInCommand } from '@integrations/application/commands/finish-slack-sign-in.command';
import type { SlackAppInstallStart } from '@integrations/application/commands/handlers/begin-slack-app-install.handler';
import type { SlackSignInEnd } from '@integrations/application/commands/handlers/finish-slack-sign-in.handler';
import type { SlackConnectionDto } from '@integrations/application/dto/slack-connection.dto';
import type { SlackSignInStart } from '@integrations/application/ports/slack-sign-in.port';
import { ReadSlackConnectionQuery } from '@integrations/application/queries/read-slack-connection.query';
import { OAuth2StartResponseDto } from '@integrations/presentation/http/dto/oauth2-start.response.dto';
import { SlackAppInstallResponseDto } from '@integrations/presentation/http/dto/slack-app-install.response.dto';
import { SlackConnectionResponseDto } from '@integrations/presentation/http/dto/slack-connection.response.dto';
import { SLACK_CALLBACK_ROUTE } from '@integrations/presentation/http/oauth2-callback-route';
import {
  type CookieJar,
  OAuth2NonceCookie,
} from '@integrations/presentation/http/oauth2-nonce-cookie';
import {
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Inject,
  NotFoundException,
  Param,
  Post,
  Query,
  Req,
  Res,
} from '@nestjs/common';
import { CommandBus, QueryBus } from '@nestjs/cqrs';
import {
  ApiExcludeEndpoint,
  ApiForbiddenResponse,
  ApiNoContentResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import type { AuthenticatedUser } from '@platform/http/authenticated-user';
import { AllowAnonymous } from '@platform/http/decorators/allow-anonymous.decorator';
import {
  CurrentUser,
  OptionalUser,
} from '@platform/http/decorators/current-user.decorator';
import { RateLimited } from '@platform/http/decorators/rate-limited.decorator';
import type { RequestHeaders } from '@platform/http/request-headers';
import { nonEmpty } from '@shared-kernel/domain/non-empty';

interface Redirectable extends CookieJar {
  redirect(url: string): void;
}

const FAILED = '/?slack=failed';

const landingFor = (end: SlackSignInEnd): string => {
  if (end.slug === null) {
    return FAILED;
  }

  return end.kind === 'connected'
    ? `/${end.slug}?slack=connected`
    : `/${end.slug}?slack=${end.reason}`;
};

@ApiTags('slack')
@Controller()
export class SlackConnectionController {
  constructor(
    private readonly commandBus: CommandBus,
    private readonly queryBus: QueryBus,
    @Inject(OAuth2NonceCookie) private readonly nonceCookie: OAuth2NonceCookie,
  ) {}

  @Get('workspaces/:slug/slack')
  @ApiOperation({
    operationId: 'readSlackConnection',
    summary: 'Read whether a workspace and its agents are in Slack',
  })
  @ApiParam({ name: 'slug', example: 'acme' })
  @ApiOkResponse({ type: SlackConnectionResponseDto })
  @ApiUnauthorizedResponse({ description: 'No valid session' })
  @ApiNotFoundResponse({ description: 'No such workspace for this caller' })
  async read(
    @Param('slug') slug: string,
    @CurrentUser() user: AuthenticatedUser,
  ): Promise<SlackConnectionResponseDto> {
    const connection = await this.queryBus.execute<
      ReadSlackConnectionQuery,
      SlackConnectionDto | null
    >(new ReadSlackConnectionQuery(slug, user.id));

    if (!connection) {
      throw new NotFoundException();
    }

    return new SlackConnectionResponseDto(connection);
  }

  @Post('workspaces/:slug/slack/connect')
  @ApiOperation({
    operationId: 'connectSlack',
    summary:
      'Begin connecting a workspace to Slack, with an app for each agent',
  })
  @ApiParam({ name: 'slug', example: 'acme' })
  @ApiOkResponse({ type: OAuth2StartResponseDto })
  @ApiUnauthorizedResponse({ description: 'No valid session' })
  @ApiForbiddenResponse({ description: 'The caller is not a workspace admin' })
  @ApiNotFoundResponse({
    description:
      'No such workspace for this caller, or this Spotlight has no Slack app',
  })
  @HttpCode(HttpStatus.OK)
  async connect(
    @Param('slug') slug: string,
    @CurrentUser() user: AuthenticatedUser,
    @Res({ passthrough: true }) response: CookieJar,
  ): Promise<OAuth2StartResponseDto> {
    const started = await this.commandBus.execute<
      BeginSlackConnectionCommand,
      SlackSignInStart | null
    >(new BeginSlackConnectionCommand(slug, user.id));

    if (!started) {
      throw new NotFoundException();
    }

    this.nonceCookie.set(response, started.nonce, started.expiresAt);

    return new OAuth2StartResponseDto(started.url);
  }

  @Post('workspaces/:slug/slack/agents/:agentId/install')
  @ApiOperation({
    operationId: 'installAgentInSlack',
    summary: 'Install the Slack app of an agent, where Slack wants a person to',
  })
  @ApiParam({ name: 'slug', example: 'acme' })
  @ApiParam({ name: 'agentId' })
  @ApiOkResponse({ type: SlackAppInstallResponseDto })
  @ApiUnauthorizedResponse({ description: 'No valid session' })
  @ApiForbiddenResponse({ description: 'The caller is not a workspace admin' })
  @ApiNotFoundResponse({
    description: 'No such workspace for this caller, or no app of this agent',
  })
  @HttpCode(HttpStatus.OK)
  async install(
    @Param('slug') slug: string,
    @Param('agentId') agentId: string,
    @CurrentUser() user: AuthenticatedUser,
    @Res({ passthrough: true }) response: CookieJar,
  ): Promise<SlackAppInstallResponseDto> {
    const tried = await this.commandBus.execute<
      BeginSlackAppInstallCommand,
      SlackAppInstallStart | null
    >(new BeginSlackAppInstallCommand(slug, agentId, user.id));

    if (!tried) {
      throw new NotFoundException();
    }

    if (tried.kind === 'installed') {
      return new SlackAppInstallResponseDto(true, null);
    }

    if (tried.start) {
      this.nonceCookie.set(response, tried.start.nonce, tried.start.expiresAt);
    }

    return new SlackAppInstallResponseDto(false, tried.start?.url ?? null);
  }

  @Delete('workspaces/:slug/slack')
  @ApiOperation({
    operationId: 'disconnectSlack',
    summary: 'Take a workspace and its agents out of Slack',
  })
  @ApiParam({ name: 'slug', example: 'acme' })
  @ApiNoContentResponse({ description: 'The apps of the agents go now' })
  @ApiUnauthorizedResponse({ description: 'No valid session' })
  @ApiForbiddenResponse({ description: 'The caller is not a workspace admin' })
  @ApiNotFoundResponse({
    description: 'No such workspace for this caller, or it is not connected',
  })
  @HttpCode(HttpStatus.NO_CONTENT)
  async disconnect(
    @Param('slug') slug: string,
    @CurrentUser() user: AuthenticatedUser,
  ): Promise<void> {
    const disconnected = await this.commandBus.execute<
      DisconnectSlackCommand,
      boolean
    >(new DisconnectSlackCommand(slug, user.id));

    if (!disconnected) {
      throw new NotFoundException();
    }
  }

  @Get(SLACK_CALLBACK_ROUTE)
  @AllowAnonymous({ readsSession: true })
  @RateLimited({ name: 'slack-callback', max: 30, windowSeconds: 60 })
  @ApiExcludeEndpoint()
  async callback(
    @Query('state') state: string | undefined,
    @Query('code') code: string | undefined,
    @Req() request: { readonly headers: RequestHeaders },
    @Res() response: Redirectable,
    @OptionalUser() viewer: AuthenticatedUser | null,
  ): Promise<void> {
    const nonce = this.nonceCookie.readFrom(request.headers);
    this.nonceCookie.clear(response);

    if (!nonEmpty(state) || !nonEmpty(code) || !nonEmpty(nonce) || !viewer) {
      response.redirect(FAILED);

      return;
    }

    response.redirect(
      landingFor(
        await this.commandBus.execute<FinishSlackSignInCommand, SlackSignInEnd>(
          new FinishSlackSignInCommand(state, code, nonce, viewer.id),
        ),
      ),
    );
  }
}
