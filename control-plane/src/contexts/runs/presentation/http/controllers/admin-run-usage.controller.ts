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
import { isoTimeOf } from '@platform/http/iso-time';
import { AnnounceRunUsageCommand } from '@runs/application/commands/run-usage-announcement.commands';
import type { RunUsageAnnouncementDto } from '@runs/application/dto/run-usage-announcement.dto';
import { AnnounceRunUsageRequestDto } from '@runs/presentation/http/dto/run-usage-announcement.request.dto';
import { AnnounceRunUsageResponseDto } from '@runs/presentation/http/dto/run-usage-announcement.response.dto';
import {
  LONGEST_PAGE,
  PAGE_LIMIT,
} from '@shared-kernel/application/dto/page.dto';
import { nonEmpty } from '@shared-kernel/domain/non-empty';

const UNCLEAR =
  'Sorry, the body must give since as an ISO 8601 time, as in {"since": "2026-11-28T09:00:00Z"}, and after as the next cursor of the call before and limit as a whole number above 0, if it gives them.';

const announcementOf = (raw: unknown): AnnounceRunUsageCommand => {
  const body: object = typeof raw === 'object' && raw !== null ? raw : {};
  const since: unknown = Reflect.get(body, 'since');
  const after: unknown = Reflect.get(body, 'after');
  const limit: unknown = Reflect.get(body, 'limit') ?? PAGE_LIMIT;

  if (
    typeof since !== 'string' ||
    (after !== undefined && typeof after !== 'string') ||
    typeof limit !== 'number' ||
    !Number.isInteger(limit) ||
    limit < 1
  ) {
    throw new BadRequestException(UNCLEAR);
  }

  return new AnnounceRunUsageCommand(
    isoTimeOf('since', since),
    nonEmpty(after) ? after : null,
    Math.min(limit, LONGEST_PAGE),
  );
};

@AdminController('run-usage')
export class AdminRunUsageController {
  constructor(private readonly commandBus: CommandBus) {}

  @Post('announce')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    operationId: 'announceRunUsage',
    summary: 'Announce the recorded usage of ended runs again, one page a call',
    description:
      'Spotlight announces the usage of each ended run once, when it records it. Replays, searches and Insights count the usage from that announcement. This announces again the usage of the ended runs that Spotlight recorded at or after since, at most limit runs a call, in the order Spotlight recorded their usage, then by run ID. A run whose stored row cannot be read is skipped, logged and not counted in announced. Pass the next of the answer as after to announce the next runs, until next is null. Each of them counts a run once, so a run that they counted before stays as it is. The event webhook gets each announcement too: a receiver drops a repeat by its runId and attempt. Use it after a deploy that changed how Spotlight announces usage, with since a little before the deploy started. Use it too after repairing a stored run that Spotlight could not read: Spotlight recorded that run’s usage as unknown without announcing it, and its replay waits until it is announced. Give since a little before the time of the error that Spotlight logged for the run.',
  })
  @ApiBody({ type: AnnounceRunUsageRequestDto })
  @ApiOkResponse({ type: AnnounceRunUsageResponseDto })
  @ApiBadRequestResponse({
    description:
      'A body without since as an ISO 8601 time, or with an after or a limit that is not valid',
  })
  @ApiUnprocessableEntityResponse({
    description: 'An after that a call with this since did not give',
  })
  @ApiNotFoundResponse({ description: 'No admin token is set' })
  async announce(
    @Body() body: AnnounceRunUsageRequestDto | undefined,
  ): Promise<AnnounceRunUsageResponseDto> {
    return new AnnounceRunUsageResponseDto(
      await this.commandBus.execute<
        AnnounceRunUsageCommand,
        RunUsageAnnouncementDto
      >(announcementOf(body)),
    );
  }
}
