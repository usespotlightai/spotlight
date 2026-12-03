import type { UsageSweepDto } from '@maintenance/application/dto/maintenance.dto';
import { ApiProperty } from '@nestjs/swagger';

export const SWEEP_DESCRIPTION =
  'Spotlight sweeps every usage pattern detector over the runs of each line every 6 hours, on a schedule it keeps across restarts, and runs the detectors that read run digests, such as failing tool calls and retry loops, about 2 minutes after a run of the line is digested. This makes the sweep of the line due now: it runs within seconds, and the patterns it surfaces show in the line’s patterns. The next sweep then comes 6 hours later.';

export class UsageSweepResponseDto {
  @ApiProperty({ example: 'line_1' })
  readonly lineId: string;

  @ApiProperty({
    example: '2026-12-03T15:20:00.000Z',
    description:
      'When the sweep is due: now, or the sweep already due. Spotlight runs it within seconds, and the patterns it surfaces show in the line’s patterns',
  })
  readonly sweepDueAt: string;

  constructor(sweep: UsageSweepDto) {
    this.lineId = sweep.lineId;
    this.sweepDueAt = sweep.sweepDueAt;
  }
}
