import { BadRequestException, Get, Query } from '@nestjs/common';
import { QueryBus } from '@nestjs/cqrs';
import {
  ApiBadRequestResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiQuery,
  ApiUnprocessableEntityResponse,
} from '@nestjs/swagger';
import { AdminController } from '@platform/http/decorators/admin-controller.decorator';
import { isoTimeOf } from '@platform/http/iso-time';
import { pageLimitOf } from '@platform/http/page-limit';
import type { EndedPlatformRunnerDto } from '@runners/application/dto/ended-platform-runner.dto';
import { ListEndedPlatformRunnersQuery } from '@runners/application/queries/list-ended-platform-runners.query';
import { EndedPlatformRunnerPageResponseDto } from '@runners/presentation/http/dto/ended-platform-runner.response.dto';
import {
  LONGEST_PAGE,
  type Page,
  PAGE_LIMIT,
} from '@shared-kernel/application/dto/page.dto';
import { nonEmpty } from '@shared-kernel/domain/non-empty';

const timeOf = (field: string, raw: string | undefined): Date => {
  if (!nonEmpty(raw)) {
    throw new BadRequestException(
      'Provide since and until as ISO 8601 timestamps.',
    );
  }

  return isoTimeOf(field, raw);
};

const windowOf = (
  since: string | undefined,
  until: string | undefined,
): { since: Date; until: Date } => {
  const window = {
    since: timeOf('since', since),
    until: timeOf('until', until),
  };

  if (window.until <= window.since) {
    throw new BadRequestException(
      'The until timestamp must be later than since.',
    );
  }

  return window;
};

@AdminController('ended-platform-runners')
export class AdminEndedPlatformRunnersController {
  constructor(private readonly queryBus: QueryBus) {}

  @Get()
  @ApiOperation({
    operationId: 'listEndedPlatformRunners',
    summary:
      'List the ended runners of the platform pools of every workspace, in the order they ended',
    description:
      'Spotlight sends runners.runner-ended.v1 to the event webhook for each of them. A receiver can compare what it got with this list, and find a runner whose event it missed by its runnerId. A runner that Spotlight released before it claimed work can be absent here, although its event was sent. A runner can join a window that you already read. Spotlight lists each one a moment after it ended, and later when it handles the end of the run late. One that stopped sending heartbeats is listed only once its work ends, at the time Spotlight last heard from it. So read past windows again, and count each runnerId once.',
  })
  @ApiQuery({
    name: 'since',
    type: String,
    example: '2026-12-22T00:00:00Z',
    description:
      'Only the runners that ended at or after this time, as an ISO 8601 time',
  })
  @ApiQuery({
    name: 'until',
    type: String,
    example: '2026-12-23T00:00:00Z',
    description:
      'Only the runners that ended before this time, as an ISO 8601 time',
  })
  @ApiQuery({
    name: 'after',
    required: false,
    type: String,
    description: 'The `next` cursor of the page before',
  })
  @ApiQuery({
    name: 'limit',
    required: false,
    type: Number,
    description: `At most this many, ${PAGE_LIMIT} by default, up to ${LONGEST_PAGE}`,
  })
  @ApiOkResponse({ type: EndedPlatformRunnerPageResponseDto })
  @ApiBadRequestResponse({
    description:
      'No since or until as an ISO 8601 time, an until that is not after since, or a page limit that is not a whole number above 0',
  })
  @ApiUnprocessableEntityResponse({
    description: 'A page cursor that this list did not give',
  })
  @ApiNotFoundResponse({ description: 'No admin token is set' })
  async list(
    @Query('since') since: string | undefined,
    @Query('until') until: string | undefined,
    @Query('after') after: string | undefined,
    @Query('limit') limit: string | undefined,
  ): Promise<EndedPlatformRunnerPageResponseDto> {
    const window = windowOf(since, until);
    const page = await this.queryBus.execute<
      ListEndedPlatformRunnersQuery,
      Page<EndedPlatformRunnerDto>
    >(
      new ListEndedPlatformRunnersQuery(
        window.since,
        window.until,
        nonEmpty(after) ? after : null,
        pageLimitOf(limit),
      ),
    );

    return new EndedPlatformRunnerPageResponseDto(page);
  }
}
