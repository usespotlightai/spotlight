import { RebuildRunDigestsCommand } from '@maintenance/application/commands/rebuild-run-digests.command';
import type { RunDigestsRebuildDto } from '@maintenance/application/dto/maintenance.dto';
import { RebuildRunDigestsRequestDto } from '@maintenance/presentation/http/dto/run-digests-rebuild.request.dto';
import { RebuildRunDigestsResponseDto } from '@maintenance/presentation/http/dto/run-digests-rebuild.response.dto';
import {
  BadRequestException,
  Body,
  HttpCode,
  HttpStatus,
  Post,
} from '@nestjs/common';
import { CommandBus } from '@nestjs/cqrs';
import {
  ApiBadRequestResponse,
  ApiBody,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiUnprocessableEntityResponse,
} from '@nestjs/swagger';
import { AdminController } from '@platform/http/decorators/admin-controller.decorator';
import {
  LONGEST_PAGE,
  PAGE_LIMIT,
} from '@shared-kernel/application/dto/page.dto';
import { nonEmpty } from '@shared-kernel/domain/non-empty';

const UNCLEAR =
  'Sorry, the body must give after as the next cursor of the call before and limit as a whole number above 0, if it gives them.';

const rebuildOf = (raw: unknown): RebuildRunDigestsCommand => {
  const body: object = typeof raw === 'object' && raw !== null ? raw : {};
  const after: unknown = Reflect.get(body, 'after');
  const limit: unknown = Reflect.get(body, 'limit') ?? PAGE_LIMIT;

  if (
    (after !== undefined && typeof after !== 'string') ||
    typeof limit !== 'number' ||
    !Number.isInteger(limit) ||
    limit < 1
  ) {
    throw new BadRequestException(UNCLEAR);
  }

  return new RebuildRunDigestsCommand(
    nonEmpty(after) ? after : null,
    Math.min(limit, LONGEST_PAGE),
  );
};

@AdminController('run-digests')
export class AdminRunDigestsController {
  constructor(private readonly commandBus: CommandBus) {}

  @Post('rebuild')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    operationId: 'rebuildRunDigests',
    summary:
      'Digest the task run attempts of the last 30 days from their stored journals, one page a call',
    description:
      'Spotlight keeps a digest of each task run attempt, such as its failed tool calls, once it records the usage of the attempt, and keeps it 30 days. Usage patterns read the digests, not the journals, and measure nothing at a station while one of its runs has an attempt with no digest. This reads the run attempts whose usage Spotlight recorded in the last 30 days, at most limit a call, in the order Spotlight recorded them. It digests each task run attempt that has no digest, an unreadable or undigestible digest, or a digest of an older shape than the current one. An attempt whose journal cannot be read gets an unreadable digest. An attempt whose journal it cannot digest is logged, reported and gets an undigestible digest. An attempt whose digest cannot be saved is logged, reported and passed over. Usage patterns count unreadable and undigestible attempts as not failing, and do not judge a window in which more than a quarter of the attempts are not read. A digest read from a journal is never replaced by an unreadable or undigestible one. Pass the next of the answer as after to read the next attempts, until next is null. A digest that does not change is not saved again, so a call can be repeated, and a stopped rebuild goes on from the last next it gave. Spotlight does the same once each time it starts, for the attempts recorded before the start, so the usage patterns that read digests do not start blind after an upgrade. Use this to digest again sooner, or once a run is repaired.',
  })
  @ApiBody({ type: RebuildRunDigestsRequestDto })
  @ApiOkResponse({ type: RebuildRunDigestsResponseDto })
  @ApiBadRequestResponse({
    description: 'A body with an after or a limit that is not valid',
  })
  @ApiUnprocessableEntityResponse({
    description:
      'An after that no call gave, or one older than the last 30 days',
  })
  @ApiNotFoundResponse({ description: 'No admin token is set' })
  async rebuild(
    @Body() body: RebuildRunDigestsRequestDto | undefined,
  ): Promise<RebuildRunDigestsResponseDto> {
    return new RebuildRunDigestsResponseDto(
      await this.commandBus.execute<
        RebuildRunDigestsCommand,
        RunDigestsRebuildDto
      >(rebuildOf(body)),
    );
  }
}
