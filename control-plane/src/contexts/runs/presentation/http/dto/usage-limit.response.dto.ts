import { ApiProperty } from '@nestjs/swagger';
import type { UsageLimitDto } from '@runs/application/dto/usage-limit.dto';

export class UsageLimitResponseDto {
  @ApiProperty({ example: 'claude-code' })
  readonly harness: string;

  @ApiProperty({ example: 'Claude Code' })
  readonly harnessName: string;

  @ApiProperty({
    example: "You've hit your weekly limit · resets 3pm (UTC)",
    description: 'What the harness said when a run hit the limit',
  })
  readonly message: string;

  @ApiProperty({
    example: '2026-11-30T15:00:00.000Z',
    description:
      'When the limit resets. Runs of this harness in the workspace wait until then, and start again on their own.',
  })
  readonly resetsAt: string;

  @ApiProperty({
    description:
      'Whether the harness named the reset time; when it did not, Spotlight tries again after a short hold',
  })
  readonly resetKnown: boolean;

  @ApiProperty({
    example: '2026-11-30T03:11:12.875Z',
    description: 'When a run first hit the limit',
  })
  readonly since: string;

  constructor(dto: UsageLimitDto) {
    this.harness = dto.harness;
    this.harnessName = dto.harnessName;
    this.message = dto.message;
    this.resetsAt = dto.resetsAt;
    this.resetKnown = dto.resetKnown;
    this.since = dto.since;
  }
}
