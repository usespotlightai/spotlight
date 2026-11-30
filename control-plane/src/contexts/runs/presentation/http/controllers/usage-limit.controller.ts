import { Controller, Get, NotFoundException, Param } from '@nestjs/common';
import { QueryBus } from '@nestjs/cqrs';
import {
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import type { AuthenticatedUser } from '@platform/http/authenticated-user';
import { CurrentUser } from '@platform/http/decorators/current-user.decorator';
import type { UsageLimitDto } from '@runs/application/dto/usage-limit.dto';
import { ListUsageLimitsQuery } from '@runs/application/queries/usage-limits.query';
import { UsageLimitResponseDto } from '@runs/presentation/http/dto/usage-limit.response.dto';

@ApiTags('harnesses')
@ApiUnauthorizedResponse({ description: 'No valid session' })
@ApiParam({ name: 'slug', example: 'acme' })
@Controller('workspaces/:slug/usage-limits')
export class UsageLimitController {
  constructor(private readonly queryBus: QueryBus) {}

  @Get()
  @ApiOperation({
    operationId: 'listUsageLimits',
    summary:
      'List the harness accounts whose usage limit paused agent work in the workspace, until they reset',
  })
  @ApiOkResponse({ type: UsageLimitResponseDto, isArray: true })
  @ApiNotFoundResponse({ description: 'No such workspace for this caller' })
  async list(
    @Param('slug') slug: string,
    @CurrentUser() user: AuthenticatedUser,
  ): Promise<UsageLimitResponseDto[]> {
    const limits = await this.queryBus.execute<
      ListUsageLimitsQuery,
      UsageLimitDto[] | null
    >(new ListUsageLimitsQuery(slug, user.id));

    if (!limits) {
      throw new NotFoundException();
    }

    return limits.map((each) => new UsageLimitResponseDto(each));
  }
}
