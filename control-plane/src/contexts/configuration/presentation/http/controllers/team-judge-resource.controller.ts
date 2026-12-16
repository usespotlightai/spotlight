import {
  CreateTeamJudgeCommand,
  DeleteTeamJudgeCommand,
  UpdateTeamJudgeCommand,
} from '@configuration/application/commands/team-judge.commands';
import type { TeamJudgeResourceDto } from '@configuration/application/dto/team-judge-resource.dto';
import {
  ImportTeamJudgeQuery,
  ListTeamJudgesQuery,
  ReadTeamJudgeQuery,
} from '@configuration/application/queries/team-judge.queries';
import {
  JUDGE_EFFORT,
  JUDGE_HARNESS,
  JUDGE_MODEL,
  JUDGE_PROFILE,
  TeamJudgeResourceResponseDto,
} from '@configuration/presentation/http/dto/team-judge-resource.response.dto';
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

const KIND = 'team-judge';

const TeamJudgeResource = resourceApi({
  kind: KIND,
  plural: 'team-judges',
  tag: 'team-judges',
  representation: TeamJudgeResourceResponseDto,
  addressExample: 'core',
});

const DEFINITION = ApiBody({
  schema: {
    type: 'object',
    required: ['harness', 'profile', 'model', 'effort'],
    properties: {
      harness: {
        type: 'string',
        example: 'claude-code',
        description: JUDGE_HARNESS,
      },
      profile: {
        type: 'string',
        example: 'careful',
        description: JUDGE_PROFILE,
      },
      model: {
        type: 'string',
        example: 'claude-opus-5-5',
        description: JUDGE_MODEL,
      },
      effort: {
        type: 'string',
        enum: [...EFFORTS],
        example: 'high',
        description: JUDGE_EFFORT,
      },
    },
  },
});

const ID = ApiParam({
  name: 'id',
  example: '7d3a9e1c-2b64-4f8a-9c5e-0a1b2c3d4e5f',
});

const WORKSPACE = ApiParam({
  name: 'workspaceId',
  example: '5b1e9d2c-7a43-4f8e-b6c0-3d9a8e1f2b57',
});

const representation = (judge: TeamJudgeResourceDto) =>
  new TeamJudgeResourceResponseDto(judge);

@TeamJudgeResource.Controller()
export class TeamJudgeResourceController {
  constructor(
    private readonly queryBus: QueryBus,
    private readonly commandBus: CommandBus,
  ) {}

  @TeamJudgeResource.Create(
    'teams/:teamId/team-judges',
    "Set the team's replay judge; a team has one, and judges nothing until it is set",
  )
  @ApiParam({ name: 'teamId', example: '9c2e6d5a-1f47-4c8b-9a3d-2b7e5f0c1d84' })
  @DEFINITION
  async create(
    @Param('teamId') teamId: string,
    @IdempotencyKeyHeader() key: string,
    @Body() body: unknown,
    @CurrentActor() actor: Actor,
  ): Promise<TeamJudgeResourceResponseDto> {
    return respondCreated(
      KIND,
      await this.commandBus.execute<
        CreateTeamJudgeCommand,
        ResourceCreated | null
      >(new CreateTeamJudgeCommand(teamId, actor, key, body)),
      (id) => this.toResponse(id, actor.principal),
    );
  }

  @TeamJudgeResource.Read('team-judges/:id', "Read a team's replay judge")
  @ID
  read(
    @Param('id') id: string,
    @CurrentPrincipal() principal: Principal,
  ): Promise<TeamJudgeResourceResponseDto> {
    return this.toResponse(id, principal);
  }

  @TeamJudgeResource.Update(
    'team-judges/:id',
    "Update a team's replay judge; readings judged by the old one go stale",
  )
  @ID
  @DEFINITION
  async update(
    @Param('id') id: string,
    @IfMatch() version: number,
    @Body() body: unknown,
    @CurrentActor() actor: Actor,
  ): Promise<TeamJudgeResourceResponseDto> {
    return respondUpdated(
      KIND,
      await this.commandBus.execute<
        UpdateTeamJudgeCommand,
        ResourceUpdated | null
      >(new UpdateTeamJudgeCommand(id, actor, version, body)),
      (updated) => this.toResponse(updated, actor.principal),
    );
  }

  @TeamJudgeResource.Delete(
    'team-judges/:id',
    "Delete a team's replay judge, which holds the team's judging until one is set",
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
        DeleteTeamJudgeCommand,
        ResourceDeleted | null
      >(new DeleteTeamJudgeCommand(id, actor, version)),
    );
  }

  @TeamJudgeResource.Import(
    'workspaces/:workspaceId/team-judges/import',
    "Find a team's replay judge by the team's key, to import it",
  )
  @WORKSPACE
  async import(
    @Param('workspaceId') workspaceId: string,
    @Query('address') address: string | undefined,
    @CurrentPrincipal() principal: Principal,
  ): Promise<TeamJudgeResourceResponseDto> {
    return respondFound(
      KIND,
      await this.queryBus.execute<
        ImportTeamJudgeQuery,
        TeamJudgeResourceDto | null
      >(new ImportTeamJudgeQuery(workspaceId, address ?? '', principal)),
      representation,
    );
  }

  @TeamJudgeResource.List(
    'workspaces/:workspaceId/team-judges',
    'List the replay judges of the teams of a workspace, one per team that set one',
  )
  @WORKSPACE
  async list(
    @Param('workspaceId') workspaceId: string,
    @CurrentPrincipal() principal: Principal,
  ): Promise<ResourceList<TeamJudgeResourceResponseDto>> {
    return respondListed(
      await this.queryBus.execute<
        ListTeamJudgesQuery,
        readonly TeamJudgeResourceDto[] | null
      >(new ListTeamJudgesQuery(workspaceId, principal)),
      representation,
    );
  }

  private async toResponse(
    id: string,
    principal: Principal,
  ): Promise<TeamJudgeResourceResponseDto> {
    return respondFound(
      KIND,
      await this.queryBus.execute<
        ReadTeamJudgeQuery,
        TeamJudgeResourceDto | null
      >(new ReadTeamJudgeQuery(id, principal)),
      representation,
    );
  }
}
