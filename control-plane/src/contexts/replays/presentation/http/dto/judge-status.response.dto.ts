import { ApiProperty } from '@nestjs/swagger';
import type { JudgeStatusDto } from '@replays/application/dto/judge-status.dto';

export class JudgeStatusResponseDto {
  @ApiProperty({
    nullable: true,
    type: String,
    example: 'Judged by claude-opus-5-5 (high) on profile careful.',
    description: "Who judges the team's readings; null while judging is held",
  })
  readonly judgedBy: string | null;

  @ApiProperty({
    nullable: true,
    type: String,
    example: "Set the team's judge in Terraform.",
    description:
      'Why judging is held, so searches, calibrations, canaries and checks do not start; null while the judge can judge',
  })
  readonly heldBecause: string | null;

  constructor(status: JudgeStatusDto) {
    this.judgedBy = status.judgedBy;
    this.heldBecause = status.heldBecause;
  }
}
