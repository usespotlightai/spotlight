import { RepairSendBacksCommand } from '@insights/application/commands/repair-send-backs.command';
import type { SendBacksRepairDto } from '@insights/application/dto/send-backs-repair.dto';
import {
  RepairSendBacksRequestDto,
  SAVES,
} from '@insights/presentation/http/dto/send-backs-repair.request.dto';
import { RepairSendBacksResponseDto } from '@insights/presentation/http/dto/send-backs-repair.response.dto';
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
} from '@nestjs/swagger';
import { AdminController } from '@platform/http/decorators/admin-controller.decorator';
import {
  LONGEST_PAGE,
  PAGE_LIMIT,
} from '@shared-kernel/application/dto/page.dto';
import { nonEmpty } from '@shared-kernel/domain/non-empty';

const UNCLEAR =
  'Sorry, the body must give after as the next cursor of the call before, limit as a whole number above 0, and save as none, clear or all, if it gives them.';

const repairOf = (raw: unknown): RepairSendBacksCommand => {
  const body: object = typeof raw === 'object' && raw !== null ? raw : {};
  const after: unknown = Reflect.get(body, 'after');
  const limit: unknown = Reflect.get(body, 'limit') ?? PAGE_LIMIT;
  const asked: unknown = Reflect.get(body, 'save') ?? 'none';
  const save = SAVES.find((each) => each === asked);

  if (
    (after !== undefined && typeof after !== 'string') ||
    typeof limit !== 'number' ||
    !Number.isInteger(limit) ||
    limit < 1 ||
    !save
  ) {
    throw new BadRequestException(UNCLEAR);
  }

  return new RepairSendBacksCommand(
    nonEmpty(after) ? after : null,
    Math.min(limit, LONGEST_PAGE),
    save,
  );
};

@AdminController('send-backs')
export class AdminSendBacksController {
  constructor(private readonly commandBus: CommandBus) {}

  @Post('repair')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    operationId: 'repairSendBacks',
    summary:
      'Count each send-back by message for the run it sent back, one page a call',
    description:
      'A message that sent a task back did not always name the run it sent back. Insights then counted it for the latest run whose end it had heard of, so a send-back could count for an earlier run, or for none. This reads the tasks that people sent back, at most limit a call, and compares each send-back by message with the run that Work says it sent back. It saves nothing unless save says so, so call it first without save to see what would change. A correction reaches the statistics, alerts and config change outcomes as a late send-back does. A send-back is unclear when the run left a note and the person may have messaged another run of the task by name, which Spotlight did not keep. Pass the next of the answer as after to read the next tasks, until next is null. A call can be repeated: a send-back that counts for the right run stays as it is.',
  })
  @ApiBody({ type: RepairSendBacksRequestDto })
  @ApiOkResponse({ type: RepairSendBacksResponseDto })
  @ApiBadRequestResponse({
    description: 'A body with an after, a limit or a save that is not valid',
  })
  @ApiNotFoundResponse({ description: 'No admin token is set' })
  async repair(
    @Body() body: RepairSendBacksRequestDto | undefined,
  ): Promise<RepairSendBacksResponseDto> {
    return new RepairSendBacksResponseDto(
      await this.commandBus.execute<RepairSendBacksCommand, SendBacksRepairDto>(
        repairOf(body),
      ),
    );
  }
}
