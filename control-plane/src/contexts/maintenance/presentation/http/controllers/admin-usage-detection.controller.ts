import { SweepLineUsageCommand } from '@maintenance/application/commands/sweep-line-usage.command';
import type { UsageSweepDto } from '@maintenance/application/dto/maintenance.dto';
import {
  SWEEP_DESCRIPTION,
  UsageSweepResponseDto,
} from '@maintenance/presentation/http/dto/usage-sweep.response.dto';
import { HttpCode, HttpStatus, Param, Post } from '@nestjs/common';
import { CommandBus } from '@nestjs/cqrs';
import {
  ApiAcceptedResponse,
  ApiNotFoundResponse,
  ApiOperation,
  ApiParam,
} from '@nestjs/swagger';
import { AdminController } from '@platform/http/decorators/admin-controller.decorator';

@AdminController('lines')
export class AdminUsageDetectionController {
  constructor(private readonly commandBus: CommandBus) {}

  @Post(':lineId/usage-sweep')
  @HttpCode(HttpStatus.ACCEPTED)
  @ApiOperation({
    operationId: 'adminSweepLineUsage',
    summary: 'Run every usage pattern detector on a line now',
    description: SWEEP_DESCRIPTION,
  })
  @ApiParam({ name: 'lineId', type: String })
  @ApiAcceptedResponse({ type: UsageSweepResponseDto })
  @ApiNotFoundResponse({
    description: 'No such line, or no admin token is set',
  })
  async sweep(@Param('lineId') lineId: string): Promise<UsageSweepResponseDto> {
    return new UsageSweepResponseDto(
      await this.commandBus.execute<SweepLineUsageCommand, UsageSweepDto>(
        new SweepLineUsageCommand(lineId, null),
      ),
    );
  }
}
