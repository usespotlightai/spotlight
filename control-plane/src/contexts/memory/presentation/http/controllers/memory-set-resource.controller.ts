import { CreateMemorySetCommand } from '@memory/application/commands/create-memory-set.command';
import { DeleteMemorySetCommand } from '@memory/application/commands/delete-memory-set.command';
import { UpdateMemorySetCommand } from '@memory/application/commands/update-memory-set.command';
import type {
  MemorySetCheckDto,
  MemorySetResourceDto,
} from '@memory/application/dto/memory-set-resource.dto';
import { CheckMemorySetQuery } from '@memory/application/queries/check-memory-set.query';
import { ImportMemorySetQuery } from '@memory/application/queries/import-memory-set.query';
import { ListMemorySetsQuery } from '@memory/application/queries/list-memory-sets.query';
import { ReadMemorySetQuery } from '@memory/application/queries/read-memory-set.query';
import {
  MemorySetCheckResponseDto,
  MemorySetResourceResponseDto,
} from '@memory/presentation/http/dto/memory-set-resource.response.dto';
import { Body, HttpCode, HttpStatus, Param, Post, Query } from '@nestjs/common';
import { CommandBus, QueryBus } from '@nestjs/cqrs';
import {
  ApiBody,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
} from '@nestjs/swagger';
import { CurrentActor } from '@platform/http/decorators/current-actor.decorator';
import { CurrentPrincipal } from '@platform/http/decorators/current-principal.decorator';
import type { ResourceList } from '@platform/http/dto/resource-list.response.dto';
import { ApiProblemResponse } from '@platform/http/resources/conventional-api';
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
import type { Principal } from '@shared-kernel/domain/value-objects/principal.vo';

const KIND = 'memory-set';

const MemorySetResource = resourceApi({
  kind: KIND,
  plural: 'memory-sets',
  tag: 'memories',
  representation: MemorySetResourceResponseDto,
  addressExample: 'core/delivery',
});

const DEFINITION = ApiBody({
  schema: {
    type: 'object',
    required: ['files'],
    properties: {
      line: { type: 'string', nullable: true, example: 'delivery' },
      station: { type: 'string', nullable: true, example: null },
      source: {
        type: 'object',
        nullable: true,
        required: ['repository', 'path'],
        properties: {
          repository: { type: 'string', example: 'acme/handbook' },
          path: { type: 'string', example: 'memory/core/delivery' },
        },
      },
      files: {
        type: 'object',
        additionalProperties: { type: 'string' },
        example: {
          'upload-retries':
            '---\nrepository: acme/api\npaths:\n  - src/uploads\n---\nUploads retry in the request, not from a queue.\n',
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
  example: '7e4b1a9d-2c5f-4d3e-8b6a-0f9c2d7e5a18',
});

const WORKSPACE = ApiParam({
  name: 'workspaceId',
  example: '5b1e9d2c-7a43-4f8e-b6c0-3d9a8e1f2b57',
});

const representation = (set: MemorySetResourceDto) =>
  new MemorySetResourceResponseDto(set);

@MemorySetResource.Controller()
export class MemorySetResourceController {
  constructor(
    private readonly queryBus: QueryBus,
    private readonly commandBus: CommandBus,
  ) {}

  @MemorySetResource.Create(
    'teams/:teamId/memory-sets',
    'Create the memory set of a team, a line or a station',
  )
  @TEAM
  @DEFINITION
  async create(
    @Param('teamId') teamId: string,
    @IdempotencyKeyHeader() key: string,
    @Body() body: unknown,
    @CurrentActor() actor: Actor,
  ): Promise<MemorySetResourceResponseDto> {
    return respondCreated(
      KIND,
      await this.commandBus.execute<
        CreateMemorySetCommand,
        ResourceCreated | null
      >(new CreateMemorySetCommand(teamId, actor, key, body)),
      (id) => this.toResponse(id, actor.principal),
    );
  }

  @Post('teams/:teamId/memory-sets/check')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    operationId: 'checkMemorySet',
    summary:
      'Check a memory set as a plan does: what an apply would refuse, and what it would warn about',
  })
  @TEAM
  @DEFINITION
  @ApiOkResponse({ type: MemorySetCheckResponseDto })
  @ApiProblemResponse(HttpStatus.NOT_FOUND, 'No such team for this caller')
  async check(
    @Param('teamId') teamId: string,
    @Body() body: unknown,
    @CurrentPrincipal() principal: Principal,
  ): Promise<MemorySetCheckResponseDto> {
    return respondFound(
      'team',
      await this.queryBus.execute<
        CheckMemorySetQuery,
        MemorySetCheckDto | null
      >(new CheckMemorySetQuery(teamId, principal, body)),
      (checked) => new MemorySetCheckResponseDto(checked),
    );
  }

  @MemorySetResource.Read('memory-sets/:id', 'Read a memory set, files and all')
  @ID
  read(
    @Param('id') id: string,
    @CurrentPrincipal() principal: Principal,
  ): Promise<MemorySetResourceResponseDto> {
    return this.toResponse(id, principal);
  }

  @MemorySetResource.Update(
    'memory-sets/:id',
    'Replace a memory set’s source and files',
  )
  @ID
  @DEFINITION
  async update(
    @Param('id') id: string,
    @IfMatch() version: number,
    @Body() body: unknown,
    @CurrentActor() actor: Actor,
  ): Promise<MemorySetResourceResponseDto> {
    return respondUpdated(
      KIND,
      await this.commandBus.execute<
        UpdateMemorySetCommand,
        ResourceUpdated | null
      >(new UpdateMemorySetCommand(id, actor, version, body)),
      (updated) => this.toResponse(updated, actor.principal),
    );
  }

  @MemorySetResource.Delete(
    'memory-sets/:id',
    'Delete a memory set, so none of its memories stand',
  )
  @ID
  async delete(
    @Param('id') id: string,
    @IfMatch() version: number,
    @CurrentActor() actor: Actor,
  ): Promise<void> {
    respondDeleted(
      KIND,
      await this.commandBus.execute<
        DeleteMemorySetCommand,
        ResourceDeleted | null
      >(new DeleteMemorySetCommand(id, actor, version)),
    );
  }

  @MemorySetResource.Import(
    'workspaces/:workspaceId/memory-sets/import',
    'Find the memory set at an address in a workspace, to import it',
  )
  @WORKSPACE
  async import(
    @Param('workspaceId') workspaceId: string,
    @Query('address') address: string | undefined,
    @CurrentPrincipal() principal: Principal,
  ): Promise<MemorySetResourceResponseDto> {
    return respondFound(
      KIND,
      await this.queryBus.execute<
        ImportMemorySetQuery,
        MemorySetResourceDto | null
      >(new ImportMemorySetQuery(workspaceId, address ?? '', principal)),
      representation,
    );
  }

  @MemorySetResource.List(
    'workspaces/:workspaceId/memory-sets',
    'List every memory set in a workspace, across its teams, files and all',
  )
  @WORKSPACE
  async list(
    @Param('workspaceId') workspaceId: string,
    @CurrentPrincipal() principal: Principal,
  ): Promise<ResourceList<MemorySetResourceResponseDto>> {
    return respondListed(
      await this.queryBus.execute<
        ListMemorySetsQuery,
        readonly MemorySetResourceDto[] | null
      >(new ListMemorySetsQuery(workspaceId, principal)),
      representation,
    );
  }

  private async toResponse(
    id: string,
    principal: Principal,
  ): Promise<MemorySetResourceResponseDto> {
    return respondFound(
      KIND,
      await this.queryBus.execute<
        ReadMemorySetQuery,
        MemorySetResourceDto | null
      >(new ReadMemorySetQuery(id, principal)),
      representation,
    );
  }
}
