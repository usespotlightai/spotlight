import {
  BadRequestException,
  Body,
  ConflictException,
  NotFoundException,
  Param,
  Put,
} from '@nestjs/common';
import { CommandBus } from '@nestjs/cqrs';
import {
  ApiBadRequestResponse,
  ApiBody,
  ApiConflictResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiUnprocessableEntityResponse,
} from '@nestjs/swagger';
import { AdminController } from '@platform/http/decorators/admin-controller.decorator';
import { SetPlatformPoolCommand } from '@runners/application/commands/platform-pool.commands';
import type { PlatformPoolChangeDto } from '@runners/application/dto/platform-pool.dto';
import { SetWorkspacePlatformPoolRequestDto } from '@runners/presentation/http/dto/platform-pool.request.dto';
import { WorkspacePlatformPoolResponseDto } from '@runners/presentation/http/dto/platform-pool.response.dto';

const UNSET =
  'Sorry, this workspace has no platform pool, and this deployment adds none. Set SPOTLIGHT_PLATFORM_POOL_URL and SPOTLIGHT_PLATFORM_POOL_SECRET to add one.';

const KEY_TAKEN =
  'Sorry, this workspace has its own runner pool with the key spotlight, so it has no platform pool.';

const FLAGS = ['enabled', 'allowsSecrets', 'allowsReviewWork'] as const;

type Flags = { -readonly [Flag in (typeof FLAGS)[number]]?: boolean };

type PlatformPoolChange = SetPlatformPoolCommand['change'];

const unclearChange = (): BadRequestException =>
  new BadRequestException(
    'Sorry, the body must set enabled, allowsSecrets or allowsReviewWork to true or false, or maxRuns to a number or null, as in {"enabled": false}.',
  );

const flagsOf = (body: object): Flags => {
  const flags: Flags = {};

  for (const flag of FLAGS) {
    const value: unknown = Reflect.get(body, flag);

    if (value === undefined) {
      continue;
    }

    if (typeof value !== 'boolean') {
      throw unclearChange();
    }

    flags[flag] = value;
  }

  return flags;
};

const limitOf = (body: object): Pick<PlatformPoolChange, 'maxRuns'> => {
  const value: unknown = Reflect.get(body, 'maxRuns');

  if (value === undefined) {
    return {};
  }

  if (value !== null && typeof value !== 'number') {
    throw unclearChange();
  }

  return { maxRuns: value };
};

const changeOf = (raw: unknown): PlatformPoolChange => {
  const body: object = typeof raw === 'object' && raw !== null ? raw : {};
  const change = { ...flagsOf(body), ...limitOf(body) };

  if (Object.keys(change).length === 0) {
    throw unclearChange();
  }

  return change;
};

// The admin token is the authorisation. A change shows as made by Spotlight.
@AdminController('workspaces')
export class AdminPlatformPoolController {
  constructor(private readonly commandBus: CommandBus) {}

  @Put(':workspaceId/platform-pool')
  @ApiOperation({
    operationId: 'setWorkspacePlatformPool',
    summary:
      'Enable or disable the platform pool of a workspace, and set its run limit and the work it takes',
    description:
      'The platform pool is the pool that Spotlight adds to each workspace with the provisioner of this deployment. A disabled platform pool takes no work, and it stays disabled across restarts. While the deployment sets no SPOTLIGHT_PLATFORM_POOL_URL, Spotlight keeps the pool and gives it no new work, and this call can still change it. It takes runs that use secrets, and checks and diffs, only when this call allows them. With maxRuns set, it runs that many at a time, and more work waits. A field that the body does not give stays as it is. The workspace’s configuration changes record the change, made by Spotlight.',
  })
  @ApiParam({
    name: 'workspaceId',
    example: '5b1e9d2c-7a43-4f8e-b6c0-3d9a8e1f2b57',
  })
  @ApiBody({ type: SetWorkspacePlatformPoolRequestDto })
  @ApiOkResponse({ type: WorkspacePlatformPoolResponseDto })
  @ApiBadRequestResponse({
    description:
      'A body that sets none of the fields, or sets one to a value it does not take',
  })
  @ApiUnprocessableEntityResponse({
    description: 'A maxRuns that is no whole number from 1 to 10000',
  })
  @ApiConflictResponse({
    description:
      'The workspace has no platform pool and this deployment adds none, or the workspace has its own pool with the key spotlight, or the pool changed at the same time',
  })
  @ApiNotFoundResponse({
    description: 'No such workspace, or no admin token is set',
  })
  @ApiBody({ type: SetWorkspacePlatformPoolRequestDto })
  async setPlatformPool(
    @Param('workspaceId') workspaceId: string,
    @Body() body: SetWorkspacePlatformPoolRequestDto | undefined,
  ): Promise<WorkspacePlatformPoolResponseDto> {
    const changed = await this.commandBus.execute<
      SetPlatformPoolCommand,
      PlatformPoolChangeDto | null
    >(new SetPlatformPoolCommand(workspaceId, changeOf(body)));

    switch (changed?.outcome) {
      case undefined:
        throw new NotFoundException();
      case 'unset':
        throw new ConflictException(UNSET);
      case 'key-taken':
        throw new ConflictException(KEY_TAKEN);
      case 'enabled':
      case 'disabled':
        return new WorkspacePlatformPoolResponseDto(
          changed.outcome === 'enabled',
          changed.allowsSecrets,
          changed.allowsReviewWork,
          changed.maxRuns,
        );
    }
  }
}
