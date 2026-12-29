import { AdoptAgentCommand } from '@agents/application/commands/adopt-agent.command';
import { DeclareAgentCommand } from '@agents/application/commands/declare-agent.command';
import { RemoveAgentCommand } from '@agents/application/commands/remove-agent.command';
import type { AgentResourceDto } from '@agents/application/dto/agent-resource.dto';
import { ImportAgentQuery } from '@agents/application/queries/import-agent.query';
import { ListAgentResourcesQuery } from '@agents/application/queries/list-agent-resources.query';
import { ReadAgentResourceQuery } from '@agents/application/queries/read-agent-resource.query';
import {
  AGENT_COLORS,
  AGENT_SHAPES,
} from '@agents/domain/value-objects/agent-look.vo';
import { TASK_FILINGS } from '@agents/domain/value-objects/task-policy.vo';
import { AgentResourceResponseDto } from '@agents/presentation/http/dto/agent-resource.response.dto';
import { Body, Param, Query } from '@nestjs/common';
import { CommandBus, QueryBus } from '@nestjs/cqrs';
import { ApiBody, ApiParam } from '@nestjs/swagger';
import { CurrentActor } from '@platform/http/decorators/current-actor.decorator';
import { CurrentPrincipal } from '@platform/http/decorators/current-principal.decorator';
import type { ResourceList } from '@platform/http/dto/resource-list.response.dto';
import { IdempotencyKeyHeader } from '@platform/http/resources/idempotency-key.decorator';
import { IfMatch } from '@platform/http/resources/if-match.decorator';
import { resourceApi } from '@platform/http/resources/resource-api';
import {
  respondCreated,
  respondDeleted,
  respondFound,
  respondListed,
  respondUpdated,
} from '@platform/http/resources/resource-responses';
import type {
  ResourceCreated,
  ResourceDeleted,
  ResourceUpdated,
} from '@shared-kernel/application/dto/resource-outcomes.dto';
import type { Actor } from '@shared-kernel/domain/value-objects/actor.vo';
import { EFFORTS } from '@shared-kernel/domain/value-objects/effort.vo';
import type { Principal } from '@shared-kernel/domain/value-objects/principal.vo';

const KIND = 'agent';

const AgentResource = resourceApi({
  kind: KIND,
  plural: 'agents',
  tag: 'agents',
  representation: AgentResourceResponseDto,
  addressExample: 'core/juno',
});

const TEXT_LIST = { type: 'array', items: { type: 'string' } } as const;

const DEFINITION = ApiBody({
  schema: {
    type: 'object',
    required: ['key', 'name'],
    properties: {
      key: {
        type: 'string',
        example: 'juno',
        description: 'Immutable: changing it means replacing the agent',
      },
      name: {
        type: 'string',
        example: 'Juno',
        description:
          'One word that starts with a letter, of at most 24 characters. No other agent in the workspace may have it',
      },
      role: { type: 'string', example: 'Fixes flaky tests' },
      avatar: {
        type: 'object',
        nullable: true,
        required: ['shape', 'color'],
        description:
          'Left out, the agent keeps the one it has, or gets one that no other agent of the team has',
        properties: {
          shape: { type: 'string', enum: [...AGENT_SHAPES], example: 'flower' },
          color: { type: 'string', enum: [...AGENT_COLORS], example: 'amber' },
        },
      },
      prompt: {
        type: 'string',
        example: 'Ask before you change the CI setup.',
      },
      harness: {
        type: 'string',
        nullable: true,
        example: 'claude-code',
        description:
          'Left out, the agent keeps the one it has, or gets the first one that the team can use',
      },
      model: { type: 'string', nullable: true, example: 'claude-opus-5-5' },
      effort: {
        type: 'string',
        nullable: true,
        enum: [...EFFORTS],
        example: 'high',
      },
      repositories: {
        ...TEXT_LIST,
        nullable: true,
        example: ['acme/api'],
        description: 'Left out, it may use every repository of its team',
      },
      tools: {
        ...TEXT_LIST,
        example: ['sentry.list-issues'],
        description:
          'Integrations, with all their tools, or single tools. It may use no others',
      },
      tasks: {
        type: 'object',
        properties: {
          lines: { ...TEXT_LIST, example: ['delivery'] },
          file: {
            type: 'string',
            enum: [...TASK_FILINGS],
            default: 'automatic',
          },
          maxOpen: { type: 'integer', default: 2 },
        },
      },
      monthlyCeiling: { type: 'integer', default: 50 },
      routines: {
        type: 'array',
        description:
          'An agent can have 50 routines and follow-ups, those planned in the app included. One that has more already keeps them, but can’t get more',
        items: {
          type: 'object',
          required: ['key', 'instruction'],
          properties: {
            key: { type: 'string', example: 'shared-causes' },
            cron: { type: 'string', example: '0 8 * * 1-5' },
            timezone: { type: 'string', default: 'UTC' },
            on: { type: 'string', example: 'github.checks.failed' },
            match: { type: 'object', additionalProperties: { type: 'string' } },
            instruction: {
              type: 'string',
              example: 'Read the incidents that ended since last time.',
            },
          },
        },
      },
    },
  },
});

const TEAM = ApiParam({
  name: 'teamId',
  example: '9c2e6d5a-1f47-4c8b-9a3d-2b7e5f0c1d84',
});

const ID = ApiParam({
  name: 'id',
  example: '3f8a1c6e-5d27-4b9a-8e40-7c1d2f6b9a35',
});

const WORKSPACE = ApiParam({
  name: 'workspaceId',
  example: '5b1e9d2c-7a43-4f8e-b6c0-3d9a8e1f2b57',
});

const representation = (agent: AgentResourceDto) =>
  new AgentResourceResponseDto(agent);

@AgentResource.Controller()
export class AgentResourceController {
  constructor(
    private readonly queryBus: QueryBus,
    private readonly commandBus: CommandBus,
  ) {}

  @AgentResource.Create('teams/:teamId/agents', 'Create an agent of a team')
  @TEAM
  @DEFINITION
  async create(
    @Param('teamId') teamId: string,
    @IdempotencyKeyHeader() key: string,
    @Body() body: unknown,
    @CurrentActor() actor: Actor,
  ): Promise<AgentResourceResponseDto> {
    return respondCreated(
      KIND,
      await this.commandBus.execute<
        DeclareAgentCommand,
        ResourceCreated | null
      >(new DeclareAgentCommand(teamId, actor, key, body)),
      (id) => this.toResponse(id, actor.principal),
    );
  }

  @AgentResource.Read('agents/:id', 'Read an agent')
  @ID
  read(
    @Param('id') id: string,
    @CurrentPrincipal() principal: Principal,
  ): Promise<AgentResourceResponseDto> {
    return this.toResponse(id, principal);
  }

  @AgentResource.Update(
    'agents/:id',
    'Replace an agent’s settings; Terraform manages one that was added in the app from then on',
  )
  @ID
  @DEFINITION
  async update(
    @Param('id') id: string,
    @IfMatch() version: number,
    @Body() body: unknown,
    @CurrentActor() actor: Actor,
  ): Promise<AgentResourceResponseDto> {
    return respondUpdated(
      KIND,
      await this.commandBus.execute<AdoptAgentCommand, ResourceUpdated | null>(
        new AdoptAgentCommand(id, actor, version, body),
      ),
      (updated) => this.toResponse(updated, actor.principal),
    );
  }

  @AgentResource.Delete('agents/:id', 'Delete an agent')
  @ID
  async delete(
    @Param('id') id: string,
    @IfMatch() version: number,
    @CurrentActor() actor: Actor,
  ): Promise<void> {
    respondDeleted(
      KIND,
      await this.commandBus.execute<RemoveAgentCommand, ResourceDeleted | null>(
        new RemoveAgentCommand(id, actor, version),
      ),
    );
  }

  @AgentResource.Import(
    'workspaces/:workspaceId/agents/import',
    'Find the agent at an address in a workspace, to import it',
  )
  @WORKSPACE
  async import(
    @Param('workspaceId') workspaceId: string,
    @Query('address') address: string | undefined,
    @CurrentPrincipal() principal: Principal,
  ): Promise<AgentResourceResponseDto> {
    return respondFound(
      KIND,
      await this.queryBus.execute<ImportAgentQuery, AgentResourceDto | null>(
        new ImportAgentQuery(workspaceId, address ?? '', principal),
      ),
      representation,
    );
  }

  @AgentResource.List(
    'workspaces/:workspaceId/agents',
    'List every agent in a workspace, across its teams',
  )
  @WORKSPACE
  async list(
    @Param('workspaceId') workspaceId: string,
    @CurrentPrincipal() principal: Principal,
  ): Promise<ResourceList<AgentResourceResponseDto>> {
    return respondListed(
      await this.queryBus.execute<
        ListAgentResourcesQuery,
        readonly AgentResourceDto[] | null
      >(new ListAgentResourcesQuery(workspaceId, principal)),
      representation,
    );
  }

  private async toResponse(
    id: string,
    principal: Principal,
  ): Promise<AgentResourceResponseDto> {
    return respondFound(
      KIND,
      await this.queryBus.execute<
        ReadAgentResourceQuery,
        AgentResourceDto | null
      >(new ReadAgentResourceQuery(id, principal)),
      representation,
    );
  }
}
