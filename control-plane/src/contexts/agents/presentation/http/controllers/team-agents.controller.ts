import { AddAgentCommand } from '@agents/application/commands/add-agent.command';
import { ChangeAgentCommand } from '@agents/application/commands/change-agent.command';
import { DeleteAgentCommand } from '@agents/application/commands/delete-agent.command';
import { PauseAgentCommand } from '@agents/application/commands/pause-agent.command';
import { ResumeAgentCommand } from '@agents/application/commands/resume-agent.command';
import type {
  AgentSettingsDto,
  TeamAgentDto,
} from '@agents/application/dto/team-agent.dto';
import { ListAgentsQuery } from '@agents/application/queries/list-agents.query';
import { ReadAgentQuery } from '@agents/application/queries/read-agent.query';
import {
  AddAgentRequestDto,
  ChangeAgentRequestDto,
} from '@agents/presentation/http/dto/agent.request.dto';
import {
  AgentSettingsResponseDto,
  TeamAgentResponseDto,
} from '@agents/presentation/http/dto/agent.response.dto';
import {
  agentChangesInput,
  newAgentInput,
} from '@agents/presentation/http/mappers/agent-input';
import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  NotFoundException,
  Param,
  Patch,
  Post,
  Put,
} from '@nestjs/common';
import { CommandBus, QueryBus } from '@nestjs/cqrs';
import {
  ApiBadRequestResponse,
  ApiBody,
  ApiConflictResponse,
  ApiCreatedResponse,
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
import { CurrentActor } from '@platform/http/decorators/current-actor.decorator';
import { CurrentUser } from '@platform/http/decorators/current-user.decorator';
import type { Actor } from '@shared-kernel/domain/value-objects/actor.vo';

const AGENT = ApiParam({
  name: 'agentId',
  example: '3f8a1c6e-5d27-4b9a-8e40-7c1d2f6b9a35',
});

const NOT_ON_TEAM = ApiForbiddenResponse({
  description: 'The caller is not a member of the team, nor a workspace admin',
});

const NO_SUCH_AGENT = ApiNotFoundResponse({
  description: 'No such agent for this caller',
});

const CHANGED_MEANWHILE = ApiConflictResponse({
  description: 'Somebody else changed the agent at the same time',
});

@ApiTags('agents')
@ApiUnauthorizedResponse({ description: 'No valid session' })
@Controller()
export class TeamAgentsController {
  constructor(
    private readonly commandBus: CommandBus,
    private readonly queryBus: QueryBus,
  ) {}

  @Get('workspaces/:slug/agents')
  @ApiOperation({
    operationId: 'listTeamAgents',
    summary: 'List the agents of every team the caller sees, oldest first',
  })
  @ApiParam({ name: 'slug', example: 'acme-inc' })
  @ApiOkResponse({ type: TeamAgentResponseDto, isArray: true })
  @ApiNotFoundResponse({ description: 'No such workspace for this caller' })
  async list(
    @Param('slug') slug: string,
    @CurrentUser() user: AuthenticatedUser,
  ): Promise<TeamAgentResponseDto[]> {
    const listed = await this.queryBus.execute<
      ListAgentsQuery,
      readonly TeamAgentDto[] | null
    >(new ListAgentsQuery(slug, user.id));

    if (!listed) {
      throw new NotFoundException();
    }

    return listed.map((each) => new TeamAgentResponseDto(each));
  }

  @Post('teams/:teamId/agents')
  @ApiOperation({
    operationId: 'addAgent',
    summary: 'Add an agent to a team',
    description:
      'It starts with no tools and no lines, and a ceiling of $50 a month. It runs on the harness of the oldest agent of the team, or on the first one the team can use.',
  })
  @ApiParam({ name: 'teamId', example: '9c2e6d5a-1f47-4c8b-9a3d-2b7e5f0c1d84' })
  @ApiBody({ type: AddAgentRequestDto })
  @ApiCreatedResponse({ type: AgentSettingsResponseDto })
  @ApiBadRequestResponse({ description: 'A field of the wrong type' })
  @NOT_ON_TEAM
  @ApiNotFoundResponse({ description: 'No such team for this caller' })
  @ApiConflictResponse({
    description:
      'Another agent of the workspace has this name, or the team has 10 agents',
  })
  @ApiUnprocessableEntityResponse({
    description: 'A name, role or avatar that an agent can’t have',
  })
  async add(
    @Param('teamId') teamId: string,
    @Body() body: unknown,
    @CurrentActor() actor: Actor,
    @CurrentUser() user: AuthenticatedUser,
  ): Promise<AgentSettingsResponseDto> {
    const { name, role, avatar } = newAgentInput(body);
    const id = await this.commandBus.execute<AddAgentCommand, string | null>(
      new AddAgentCommand(teamId, actor, name, role, avatar),
    );

    if (id === null) {
      throw new NotFoundException();
    }

    return this.settingsOf(id, user);
  }

  @Get('agents/:agentId')
  @ApiOperation({
    operationId: 'readAgentSettings',
    summary: 'Read an agent, its settings and what the caller may change',
  })
  @AGENT
  @ApiOkResponse({ type: AgentSettingsResponseDto })
  @NO_SUCH_AGENT
  read(
    @Param('agentId') agentId: string,
    @CurrentUser() user: AuthenticatedUser,
  ): Promise<AgentSettingsResponseDto> {
    return this.settingsOf(agentId, user);
  }

  @Patch('agents/:agentId')
  @ApiOperation({
    operationId: 'changeAgentSettings',
    summary: 'Change settings of an agent; what is left out stays as it is',
  })
  @AGENT
  @ApiBody({ type: ChangeAgentRequestDto })
  @ApiOkResponse({ type: AgentSettingsResponseDto })
  @ApiBadRequestResponse({ description: 'A field of the wrong type' })
  @ApiForbiddenResponse({
    description:
      'Terraform manages the agent, the caller does not act on its team, or only a workspace admin may change one of the fields',
  })
  @NO_SUCH_AGENT
  @ApiConflictResponse({
    description:
      'Another agent of the workspace has this name, or somebody else changed the agent at the same time',
  })
  @ApiUnprocessableEntityResponse({
    description: 'A value that an agent can’t have',
  })
  async change(
    @Param('agentId') agentId: string,
    @Body() body: unknown,
    @CurrentActor() actor: Actor,
    @CurrentUser() user: AuthenticatedUser,
  ): Promise<AgentSettingsResponseDto> {
    await this.changed(
      new ChangeAgentCommand(agentId, actor, agentChangesInput(body)),
    );

    return this.settingsOf(agentId, user);
  }

  @Delete('agents/:agentId')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({
    operationId: 'deleteTeamAgent',
    summary: 'Delete an agent',
    description:
      'Also deletes its team chat, everyone’s private chats with it, and its goals, notebook and artifacts. You can’t undo this.',
  })
  @AGENT
  @ApiNoContentResponse({ description: 'The agent is gone' })
  @ApiForbiddenResponse({
    description:
      'Terraform manages the agent, or the caller is not a workspace admin',
  })
  @NO_SUCH_AGENT
  @CHANGED_MEANWHILE
  async delete(
    @Param('agentId') agentId: string,
    @CurrentActor() actor: Actor,
  ): Promise<void> {
    await this.changed(new DeleteAgentCommand(agentId, actor));
  }

  @Put('agents/:agentId/pause')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({
    operationId: 'pauseAgent',
    summary: 'Pause an agent, so that it starts nothing by itself',
    description:
      'It still answers people. This also works for an agent that Terraform manages, and an apply does not resume it.',
  })
  @AGENT
  @ApiNoContentResponse({ description: 'The agent is paused' })
  @NOT_ON_TEAM
  @NO_SUCH_AGENT
  @CHANGED_MEANWHILE
  async pause(
    @Param('agentId') agentId: string,
    @CurrentActor() actor: Actor,
  ): Promise<void> {
    await this.changed(new PauseAgentCommand(agentId, actor));
  }

  @Delete('agents/:agentId/pause')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ operationId: 'resumeAgent', summary: 'Resume an agent' })
  @AGENT
  @ApiNoContentResponse({ description: 'The agent is not paused' })
  @NOT_ON_TEAM
  @NO_SUCH_AGENT
  @CHANGED_MEANWHILE
  async resume(
    @Param('agentId') agentId: string,
    @CurrentActor() actor: Actor,
  ): Promise<void> {
    await this.changed(new ResumeAgentCommand(agentId, actor));
  }

  private async changed(command: object): Promise<void> {
    if (!(await this.commandBus.execute<object, boolean>(command))) {
      throw new NotFoundException();
    }
  }

  private async settingsOf(
    agentId: string,
    user: AuthenticatedUser,
  ): Promise<AgentSettingsResponseDto> {
    const agent = await this.queryBus.execute<
      ReadAgentQuery,
      AgentSettingsDto | null
    >(new ReadAgentQuery(agentId, user.id));

    if (!agent) {
      throw new NotFoundException();
    }

    return new AgentSettingsResponseDto(agent);
  }
}
