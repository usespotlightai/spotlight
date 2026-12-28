import type { CatalogResolution } from '@catalog/application/dto/catalog-item.dto';
import { ResolveCatalogItemQuery } from '@catalog/application/queries/resolve-catalog-item.query';
import {
  CatalogSkillResponseDto,
  CatalogToolResponseDto,
} from '@catalog/presentation/http/dto/catalog-item.response.dto';
import { Param, Query } from '@nestjs/common';
import { QueryBus } from '@nestjs/cqrs';
import { ApiParam } from '@nestjs/swagger';
import { CurrentPrincipal } from '@platform/http/decorators/current-principal.decorator';
import {
  type DataSourceQuery,
  dataSourceApi,
} from '@platform/http/resources/data-source-api';
import { ProblemException } from '@platform/http/resources/problem.exception';
import type { Principal } from '@shared-kernel/domain/value-objects/principal.vo';

const TOOL = 'catalog-tool';

const SKILL = 'catalog-skill';

const exampleQuery = (example: string): readonly DataSourceQuery[] => [
  { name: 'name', description: 'Its name in the catalog', example },
  {
    name: 'version',
    description:
      'The versions you accept, written as a Terraform version constraint. Spotlight returns the newest version that matches. One difference: ~> 1 stops below 2.0.0, while Terraform sets no upper limit.',
    example: '~> 1.0',
  },
];

const CatalogTools = dataSourceApi({
  kind: TOOL,
  tag: 'catalog',
  representation: CatalogToolResponseDto,
  query: exampleQuery('web-search'),
});

const CatalogSkills = dataSourceApi({
  kind: SKILL,
  tag: 'catalog',
  representation: CatalogSkillResponseDto,
  query: exampleQuery('research'),
});

const WORKSPACE = ApiParam({
  name: 'workspaceId',
  example: '5b1e9d2c-7a43-4f8e-b6c0-3d9a8e1f2b57',
});

const respondResolved = <R>(
  kind: string,
  resolution: CatalogResolution | null,
  toResponse: (item: Extract<CatalogResolution, { outcome: 'resolved' }>) => R,
): R => {
  switch (resolution?.outcome) {
    case 'resolved':
      return toResponse(resolution);
    case 'invalid':
      throw ProblemException.invalid(kind, resolution.problems);
    case 'unmatched':
      throw ProblemException.notFound(kind, resolution.because);
    case undefined:
      throw ProblemException.notFound(kind);
  }
};

@CatalogTools.Controller()
export class CatalogController {
  constructor(private readonly queryBus: QueryBus) {}

  @CatalogTools.Read(
    'workspaces/:workspaceId/catalog/tools',
    'Resolve a catalog tool by name and version constraint',
  )
  @WORKSPACE
  async tool(
    @Param('workspaceId') workspaceId: string,
    @Query('name') name: string | undefined,
    @Query('version') version: string | undefined,
    @CurrentPrincipal() principal: Principal,
  ): Promise<CatalogToolResponseDto> {
    return respondResolved(
      TOOL,
      await this.resolve(workspaceId, 'tool', name, version, principal),
      ({ item }) => new CatalogToolResponseDto(item),
    );
  }

  @CatalogSkills.Read(
    'workspaces/:workspaceId/catalog/skills',
    'Resolve a catalog skill by name and version constraint',
  )
  @WORKSPACE
  async skill(
    @Param('workspaceId') workspaceId: string,
    @Query('name') name: string | undefined,
    @Query('version') version: string | undefined,
    @CurrentPrincipal() principal: Principal,
  ): Promise<CatalogSkillResponseDto> {
    return respondResolved(
      SKILL,
      await this.resolve(workspaceId, 'skill', name, version, principal),
      ({ item }) => new CatalogSkillResponseDto(item),
    );
  }

  private resolve(
    workspaceId: string,
    kind: ResolveCatalogItemQuery['kind'],
    name: string | undefined,
    version: string | undefined,
    principal: Principal,
  ): Promise<CatalogResolution | null> {
    return this.queryBus.execute<
      ResolveCatalogItemQuery,
      CatalogResolution | null
    >(
      new ResolveCatalogItemQuery(
        workspaceId,
        kind,
        name ?? '',
        version ?? '',
        principal,
      ),
    );
  }
}
